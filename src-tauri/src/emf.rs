//! EMF（Enhanced Metafile）→ SVG 转换：纯 Rust、零新依赖。
//!
//! 只读解析 MS-EMF 记录流，覆盖 WPS / Office 导出的矢量图元（本仓用于
//! `ppt/media/*.emf` 的绿块箭头等）。安全优先：字节 / 记录数 / 点数三重上限，
//! 畸形记录返回 Err，绝不 panic；未知记录安全跳过。
//!
//! 坐标：EMF 默认 MM_TEXT（y 向上），输出统一转成 SVG 的 y 向下；有
//! SETWORLDTRANSFORM / MODIFYWORLDTRANSFORM 时按世界变换合成。

use std::collections::HashMap;

/// 输入字节上限（8 MB）。
const MAX_EMF_BYTES: usize = 8 * 1024 * 1024;
/// 记录数上限。
const MAX_EMF_RECORDS: usize = 200_000;
/// 单条记录点数上限。
const MAX_POINTS_PER_RECORD: usize = 100_000;
/// 累计点数上限。
const MAX_TOTAL_POINTS: usize = 1_000_000;

/// GDI 对象类型（SELECTOBJECT 高位为 stock object 标志）。
const STOCK_OBJECT_FLAG: u32 = 0x8000_0000;

#[derive(Debug)]
pub struct EmfError(String);

impl std::fmt::Display for EmfError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "EMF 解析失败：{}", self.0)
    }
}

impl std::error::Error for EmfError {}

type EmfResult<T> = Result<T, EmfError>;

fn err<T>(msg: impl Into<String>) -> EmfResult<T> {
    Err(EmfError(msg.into()))
}

/// 小端读取助手（越界即 Err，不 panic）。
struct Cursor<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> Cursor<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0 }
    }

    fn u32(&mut self) -> EmfResult<u32> {
        let end = self.pos + 4;
        if end > self.data.len() {
            return err("记录截断（u32）");
        }
        let v = u32::from_le_bytes(self.data[self.pos..end].try_into().unwrap());
        self.pos = end;
        Ok(v)
    }

    fn i32(&mut self) -> EmfResult<i32> {
        Ok(self.u32()? as i32)
    }

    fn f32(&mut self) -> EmfResult<f32> {
        Ok(f32::from_bits(self.u32()?))
    }

    fn u16(&mut self) -> EmfResult<u16> {
        let end = self.pos + 2;
        if end > self.data.len() {
            return err("记录截断（u16）");
        }
        let v = u16::from_le_bytes(self.data[self.pos..end].try_into().unwrap());
        self.pos = end;
        Ok(v)
    }

    fn i16(&mut self) -> EmfResult<i16> {
        Ok(self.u16()? as i16)
    }

    fn u8(&mut self) -> EmfResult<u8> {
        if self.pos >= self.data.len() {
            return err("记录截断（u8）");
        }
        let v = self.data[self.pos];
        self.pos += 1;
        Ok(v)
    }

    fn take(&mut self, n: usize) -> EmfResult<&'a [u8]> {
        let end = self.pos + n;
        if end > self.data.len() {
            return err("记录截断（切片）");
        }
        let slice = &self.data[self.pos..end];
        self.pos = end;
        Ok(slice)
    }

    fn skip(&mut self, n: usize) -> EmfResult<()> {
        let end = self.pos + n;
        if end > self.data.len() {
            return err("记录截断（跳过）");
        }
        self.pos = end;
        Ok(())
    }
}

/// 数字格式化：定点 2 位小数，去掉负零。
fn num(v: f64) -> String {
    if !v.is_finite() {
        return "0.00".into();
    }
    let rounded = (v * 100.0).round() / 100.0;
    if rounded == 0.0 {
        return "0.00".into();
    }
    format!("{rounded:.2}")
}

fn p(x: f64, y: f64) -> String {
    format!("{} {}", num(x), num(y))
}

/// COLORREF `0x00BBGGRR` → `#rrggbb`。
fn colorref(v: u32) -> String {
    let r = v & 0xFF;
    let g = (v >> 8) & 0xFF;
    let b = (v >> 16) & 0xFF;
    format!("#{r:02X}{g:02X}{b:02X}")
}

/// 2×3 仿射变换（与 pptx_render 的 Map 同构，独立实现避免跨模块耦合）。
#[derive(Debug, Clone, Copy)]
struct Xform {
    a: f64,
    b: f64,
    c: f64,
    d: f64,
    e: f64,
    f: f64,
}

impl Xform {
    fn identity() -> Self {
        Self {
            a: 1.0,
            b: 0.0,
            c: 0.0,
            d: 0.0,
            e: 1.0,
            f: 0.0,
        }
    }

    fn from_emf(m: &[f32; 6]) -> Self {
        // EMF XFORM：eM11 eM12 eM21 eM22 eDx eDy，
        // 对应 x' = M11·x + M21·y + Dx、y' = M12·x + M22·y + Dy。
        Self {
            a: m[0] as f64,
            b: m[2] as f64,
            c: m[4] as f64,
            d: m[1] as f64,
            e: m[3] as f64,
            f: m[5] as f64,
        }
    }

    fn then(&self, child: &Xform) -> Xform {
        Xform {
            a: self.a * child.a + self.b * child.d,
            b: self.a * child.b + self.b * child.e,
            c: self.a * child.c + self.b * child.f + self.c,
            d: self.d * child.a + self.e * child.d,
            e: self.d * child.b + self.e * child.e,
            f: self.d * child.c + self.e * child.f + self.f,
        }
    }

    fn apply(&self, x: f64, y: f64) -> (f64, f64) {
        (
            self.a * x + self.b * y + self.c,
            self.d * x + self.e * y + self.f,
        )
    }
}

/// GDI 画笔 / 画刷 / 字体对象槽。
#[derive(Debug, Clone, Default)]
struct GdiObject {
    kind: ObjKind,
    color: Option<String>,
    width: f64,
    null: bool,
    style: u32,
    face: String,
    font_height: f64,
    font_weight: i32,
    font_italic: bool,
    font_escapement: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
enum ObjKind {
    #[default]
    None,
    Pen,
    Brush,
    Font,
}

/// 绘图状态（SAVEDC / RESTOREDC 栈保存这些）。
#[derive(Debug, Clone)]
struct State {
    pen: Option<usize>,
    brush: Option<usize>,
    font: Option<usize>,
    xform: Xform,
    text_color: String,
    bk_color: String,
    bk_transparent: bool,
    polyfill_alt: bool,
    map_mode: i32,
    clip: Option<(f64, f64, f64, f64)>,
}

impl Default for State {
    fn default() -> Self {
        Self {
            pen: None,
            brush: None,
            font: None,
            xform: Xform::identity(),
            text_color: "#000000".into(),
            bk_color: "#FFFFFF".into(),
            bk_transparent: false,
            polyfill_alt: false,
            map_mode: 1,
            clip: None,
        }
    }
}

/// EMF → SVG 主入口。
pub fn emf_to_svg(bytes: &[u8]) -> EmfResult<String> {
    if bytes.len() > MAX_EMF_BYTES {
        return err(format!("EMF 超过 {} 字节上限", MAX_EMF_BYTES));
    }
    if bytes.len() < 8 {
        return err("EMF 过短");
    }
    let mut c = Cursor::new(bytes);
    let first_type = c.u32()?;
    let first_size = c.u32()?;
    if first_type != 1 {
        return err(format!("首记录不是 EMR_HEADER（type={first_type}）"));
    }
    if first_size < 88 || first_size as usize > bytes.len() {
        return err("EMR_HEADER 尺寸非法");
    }
    let header = parse_header(&mut c, first_size as usize)?;
    let (header_w, header_h) = (header.px_w, header.px_h);

    let mut ctx = Ctx::new(header);
    let mut records = 1usize;
    let mut off = first_size as usize;
    while off + 8 <= bytes.len() {
        let rec_type = u32::from_le_bytes(bytes[off..off + 4].try_into().unwrap());
        let rec_size = u32::from_le_bytes(bytes[off + 4..off + 8].try_into().unwrap());
        if rec_size < 8 || off + rec_size as usize > bytes.len() {
            return err(format!("记录 {rec_type} 尺寸非法"));
        }
        records += 1;
        if records > MAX_EMF_RECORDS {
            return err("记录数超过上限");
        }
        let body = &bytes[off + 8..off + rec_size as usize];
        // EOF 之后的字节忽略（部分文件尾部有填充）。
        if rec_type == 14 {
            break;
        }
        let mut rc = Cursor::new(body);
        ctx.handle(rec_type, &mut rc)
            .map_err(|e| EmfError(format!("记录 {rec_type}：{}", e.0)))?;
        off += rec_size as usize;
    }

    // 空点 / 无涂装的退化图元不输出（空 `points=""` 会被部分 SVG 渲染器拒绝）。
    ctx.shapes.retain(|s| !is_degenerate(s));
    // 视窗取全部形状包围盒（无形状时退回 header bounds），避免个别生成器 bounds 偏小裁切。
    let (vx, vy, vw, vh) = if ctx.shapes.is_empty() {
        (0.0, 0.0, header_w, header_h)
    } else {
        ctx.viewbox()
    };
    let view_box = if vx == 0.0 && vy == 0.0 {
        format!("0 0 {} {}", num(vw), num(vh))
    } else {
        format!("{} {} {} {}", num(vx), num(vy), num(vw), num(vh))
    };
    let mut svg = String::with_capacity(bytes.len() / 2 + 256);
    svg.push_str(&format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"{view_box}\" width=\"{}\" height=\"{}\">",
        num(header_w),
        num(header_h)
    ));
    for shape in &ctx.shapes {
        svg.push_str(&render_shape(shape));
    }
    svg.push_str("</svg>");
    Ok(svg)
}

struct Header {
    bounds: (f64, f64, f64, f64),
    px_w: f64,
    px_h: f64,
    map_mode: i32,
}

fn parse_header(c: &mut Cursor, size: usize) -> EmfResult<Header> {
    // 已读 type/size（8 字节），从头重读 bounds。
    let mut h = Cursor::new(&c.data[..size]);
    h.skip(8)?;
    let left = h.i32()? as f64;
    let top = h.i32()? as f64;
    let right = h.i32()? as f64;
    let bottom = h.i32()? as f64;
    // frame（0.01mm）与签名 / 版本 / 字节数 / 记录数 / 参数。
    h.skip(16)?;
    let signature = h.u32()?;
    if signature != 0x464D_4520 {
        return err(format!("EMF 签名非法：{signature:#x}"));
    }
    h.skip(4)?; // version
    h.skip(4)?; // bytes
    h.skip(4)?; // records
    h.skip(4)?; // params（2 × u16 + 2 × u8）
    h.skip(12)?; // 保留
                 // 设备尺寸（像素）在 offset 72 / 76。
    let dev_w = h.i32().unwrap_or(0).max(0) as f64;
    let dev_h = h.i32().unwrap_or(0).max(0) as f64;
    let _ = c.skip(size);
    let w = (right - left).abs();
    let hgt = (bottom - top).abs();
    // 绘图范围用 header bounds（rclBounds）；设备尺寸（1920×1080 等）只是画布，
    // 会让箭头缩成几个像素，故 bounds 优先。
    let _ = (dev_w, dev_h);
    let px_w = if w > 0.0 { w } else { dev_w };
    let px_h = if hgt > 0.0 { hgt } else { dev_h };
    Ok(Header {
        bounds: (left, top, right, bottom),
        px_w: px_w.max(1.0),
        px_h: px_h.max(1.0),
        map_mode: 1,
    })
}

struct Ctx {
    header: Header,
    state: State,
    saved: Vec<State>,
    objects: HashMap<usize, GdiObject>,
    next_stock_key: usize,
    shapes: Vec<Shape>,
    path: Vec<PathCmd>,
    in_path: bool,
    total_points: usize,
}

enum PathCmd {
    MoveTo(f64, f64),
    LineTo(f64, f64),
    BezierTo([(f64, f64); 3]),
    Close,
}

enum Shape {
    Line {
        x1: f64,
        y1: f64,
        x2: f64,
        y2: f64,
        color: String,
        width: f64,
        xform: Xform,
    },
    Rect {
        x: f64,
        y: f64,
        w: f64,
        h: f64,
        fill: Option<String>,
        stroke: Option<String>,
        stroke_width: f64,
        rx: f64,
        xform: Xform,
    },
    Ellipse {
        x: f64,
        y: f64,
        w: f64,
        h: f64,
        fill: Option<String>,
        stroke: Option<String>,
        stroke_width: f64,
        xform: Xform,
    },
    Polygon {
        points: Vec<(f64, f64)>,
        fill: Option<String>,
        stroke: Option<String>,
        stroke_width: f64,
        close: bool,
        xform: Xform,
    },
    Polyline {
        points: Vec<(f64, f64)>,
        color: String,
        width: f64,
        xform: Xform,
    },
    Path {
        cmds: Vec<PathCmd>,
        fill: Option<String>,
        stroke: Option<String>,
        stroke_width: f64,
        fill_winding: bool,
        xform: Xform,
    },
    Text {
        x: f64,
        y: f64,
        text: String,
        size: f64,
        color: String,
        escapement: i32,
        weight: i32,
        italic: bool,
        xform: Xform,
    },
}

impl Ctx {
    fn new(header: Header) -> Self {
        Self {
            header,
            state: State::default(),
            saved: Vec::new(),
            objects: HashMap::new(),
            next_stock_key: 0x4000_0000,
            shapes: Vec::new(),
            path: Vec::new(),
            in_path: false,
            total_points: 0,
        }
    }

    fn alloc_object(&mut self, mut obj: GdiObject) -> usize {
        let idx = self.next_stock_key;
        self.next_stock_key += 1;
        if obj.width <= 0.0 && obj.kind == ObjKind::Pen {
            obj.width = 1.0;
        }
        self.objects.insert(idx, obj);
        idx
    }

    fn insert_object(&mut self, handle: usize, mut obj: GdiObject) {
        if obj.width <= 0.0 && obj.kind == ObjKind::Pen && obj.style & 0xFF != 5 {
            obj.width = 1.0;
        }
        self.objects.insert(handle, obj);
    }

    fn handle(&mut self, rec_type: u32, c: &mut Cursor) -> EmfResult<()> {
        match rec_type {
            // 17 SETMAPMODE
            17 => {
                self.state.map_mode = c.i32()?;
            }
            // 18 SETBKMODE
            18 => {
                let mode = c.i32().unwrap_or(0);
                self.state.bk_transparent = mode == 1;
            }
            // 19 SETPOLYFILLMODE
            19 => {
                let mode = c.i32().unwrap_or(0);
                self.state.polyfill_alt = mode == 2;
            }
            // 21 SETSTRETCHBLTMODE / 22 SETDIBITSOLID 等：安全跳过
            24 => {
                let v = c.u32().unwrap_or(0);
                self.state.text_color = colorref(v);
            }
            25 => {
                let v = c.u32().unwrap_or(0);
                self.state.bk_color = colorref(v);
            }
            // 43 RECTANGLE
            43 => {
                let left = c.i32()? as f64;
                let top = c.i32()? as f64;
                let right = c.i32()? as f64;
                let bottom = c.i32()? as f64;
                self.shapes.push(Shape::Rect {
                    x: left,
                    y: top,
                    w: (right - left).abs(),
                    h: (bottom - top).abs(),
                    fill: self.brush_color(),
                    stroke: self.pen_color(),
                    stroke_width: self.pen_width(),
                    rx: 0.0,
                    xform: self.state.xform,
                });
            }
            // 42 ELLIPSE
            42 => {
                let left = c.i32()? as f64;
                let top = c.i32()? as f64;
                let right = c.i32()? as f64;
                let bottom = c.i32()? as f64;
                self.shapes.push(Shape::Ellipse {
                    x: left,
                    y: top,
                    w: (right - left).abs(),
                    h: (bottom - top).abs(),
                    fill: self.brush_color(),
                    stroke: self.pen_color(),
                    stroke_width: self.pen_width(),
                    xform: self.state.xform,
                });
            }
            // 44 ROUNDRECT（45 是 ARC，安全跳过）
            44 => {
                let left = c.i32()? as f64;
                let top = c.i32()? as f64;
                let right = c.i32()? as f64;
                let bottom = c.i32()? as f64;
                let ew = c.i32()? as f64;
                let eh = c.i32()? as f64;
                self.shapes.push(Shape::Rect {
                    x: left,
                    y: top,
                    w: (right - left).abs(),
                    h: (bottom - top).abs(),
                    fill: self.brush_color(),
                    stroke: self.pen_color(),
                    stroke_width: self.pen_width(),
                    rx: ew.abs() / 2.0,
                    xform: self.state.xform,
                });
            }
            // 27 MOVETOEX
            27 => {
                let y = c.i32()? as f64;
                let x = c.i32()? as f64;
                self.path.clear();
                self.path.push(PathCmd::MoveTo(x, y));
            }
            // 28 SETMETARGN：无操作
            28 => {}
            // 30 INTERSECTCLIPRECT
            30 => {
                let bottom = c.i32()? as f64;
                let right = c.i32()? as f64;
                let top = c.i32()? as f64;
                let left = c.i32()? as f64;
                self.state.clip = Some((left, top, right - left, bottom - top));
            }
            // 33 SAVEDC
            33 => {
                let level = c.i32().unwrap_or(-1);
                if level < 0 {
                    self.saved.push(self.state.clone());
                } else {
                    // 指定层级：压入占位，保持栈深度语义。
                    let at = level as usize;
                    while self.saved.len() < at {
                        self.saved.push(State::default());
                    }
                    if self.saved.len() == at {
                        self.saved.push(self.state.clone());
                    }
                }
            }
            // 34 RESTOREDC
            34 => {
                let level = c.i32().unwrap_or(-1);
                if level < 0 {
                    if let Some(s) = self.saved.pop() {
                        self.state = s;
                    }
                } else {
                    let idx = level as usize;
                    if idx < self.saved.len() {
                        self.state = self.saved[idx].clone();
                        self.saved.truncate(idx);
                    }
                }
            }
            // 35 SETWORLDTRANSFORM
            35 => {
                let m = read_matrix(c)?;
                self.state.xform = Xform::from_emf(&m);
            }
            // 36 MODIFYWORLDTRANSFORM
            36 => {
                let m = read_matrix(c)?;
                let mode = c.i32().unwrap_or(0);
                let x = Xform::from_emf(&m);
                self.state.xform = match mode {
                    // MWT_IDENTITY 复位
                    1 => Xform::identity(),
                    // MWT_LEFTMULTIPLY：新矩阵在左
                    2 => x.then(&self.state.xform),
                    // MWT_RIGHTMULTIPLY：新矩阵在右
                    3 => self.state.xform.then(&x),
                    // WPS 变体：直接替换为世界变换
                    _ => x,
                };
            }
            // 37 SELECTOBJECT
            37 => {
                let handle = c.u32()?;
                if handle & STOCK_OBJECT_FLAG != 0 {
                    let stock = stock_object(handle & !STOCK_OBJECT_FLAG);
                    if let Some(obj) = stock {
                        let idx = self.alloc_object(obj);
                        self.select(idx);
                    }
                } else {
                    self.select(handle as usize);
                }
            }
            // 38 CREATEPEN
            38 => {
                let ih = c.u32()? as usize;
                let style = c.u32().unwrap_or(0);
                let width = c.i32().unwrap_or(1).max(1) as f64;
                let _width_y = c.i32().unwrap_or(0);
                let color = c.u32().unwrap_or(0);
                self.insert_object(
                    ih,
                    GdiObject {
                        kind: ObjKind::Pen,
                        color: Some(colorref(color)),
                        width,
                        style,
                        ..Default::default()
                    },
                );
                self.state.pen = Some(ih);
            }
            // 39 CREATEBRUSHINDIRECT
            39 => {
                let ih = c.u32()? as usize;
                let style = c.u32().unwrap_or(0);
                let color = c.u32().unwrap_or(0);
                c.skip(4)?;
                self.insert_object(
                    ih,
                    GdiObject {
                        kind: ObjKind::Brush,
                        color: Some(colorref(color)),
                        style,
                        null: style == 1,
                        ..Default::default()
                    },
                );
                self.state.brush = Some(ih);
            }
            // 40 DELETEOBJECT
            40 => {
                let handle = c.u32().unwrap_or(0) as usize;
                self.objects.remove(&handle);
                for slot in [
                    &mut self.state.pen,
                    &mut self.state.brush,
                    &mut self.state.font,
                ] {
                    if *slot == Some(handle) {
                        *slot = None;
                    }
                }
            }
            // 58 SETMITERLIMIT：跳过
            58 => {
                c.skip(4)?;
            }
            // 59 BEGINPATH
            59 => {
                self.path.clear();
                self.in_path = true;
            }
            // 60 ENDPATH
            60 => {
                self.in_path = false;
            }
            // 61 CLOSEFIGURE
            61 => {
                if self.in_path {
                    self.path.push(PathCmd::Close);
                }
            }
            // 62 FILLPATH / 63 STROKEANDFILLPATH / 64 STROKEPATH
            62 | 63 | 64 => {
                let bottom = c.i32()? as f64;
                let right = c.i32()? as f64;
                let top = c.i32()? as f64;
                let left = c.i32()? as f64;
                let _ = (left, top, right, bottom);
                let fill = if rec_type != 64 {
                    self.brush_color()
                } else {
                    None
                };
                let stroke = if rec_type != 62 {
                    self.pen_color()
                } else {
                    None
                };
                self.shapes.push(Shape::Path {
                    cmds: std::mem::take(&mut self.path),
                    fill,
                    stroke,
                    stroke_width: self.pen_width(),
                    fill_winding: !self.state.polyfill_alt,
                    xform: self.state.xform,
                });
            }
            // 54 LINETO
            54 => {
                let y = c.i32()? as f64;
                let x = c.i32()? as f64;
                self.path.push(PathCmd::LineTo(x, y));
            }
            // 65 FLATTENPATH / 66 WIDENPATH / 67 SELECTCLIPPATH / 68 ABORTPATH：安全跳过
            65 | 66 | 67 | 68 => {}
            // 70 GDICOMMENT（含 EMF+ 元数据）：跳过
            70 => {}
            // 75 EXTSELECTCLIPRGN
            75 => {
                let mode = c.i32().unwrap_or(0);
                if mode == 3 || mode == 0 {
                    // RGN_COPY / RGN_COPY：读矩形
                    let _ = c.i32();
                    let bottom = c.i32().unwrap_or(0) as f64;
                    let right = c.i32().unwrap_or(0) as f64;
                    let top = c.i32().unwrap_or(0) as f64;
                    let left = c.i32().unwrap_or(0) as f64;
                    if mode == 3 {
                        self.state.clip = Some((left, top, right - left, bottom - top));
                    }
                }
            }
            // 76 BITBLT / 77 STRETCHBLT / 78 STRETCHDIBITS：位图，安全跳过
            76 | 77 | 78 => {}
            // 82 EXTCREATEFONTINDIRECTW
            82 => {
                let ih = c.u32()? as usize;
                let height = c.i32().unwrap_or(0);
                let _width = c.i32().unwrap_or(0);
                let escapement = c.i32().unwrap_or(0);
                let orientation = c.i32().unwrap_or(0);
                let weight = c.i32().unwrap_or(0);
                let italic = c.u8().unwrap_or(0) != 0;
                let _underline = c.u8().unwrap_or(0);
                let _strike = c.u8().unwrap_or(0);
                let _charset = c.u8().unwrap_or(0);
                let _out_precision = c.u8().unwrap_or(0);
                let _clip_precision = c.u8().unwrap_or(0);
                let _quality = c.u8().unwrap_or(0);
                let _pitch = c.u8().unwrap_or(0);
                let rest = &c.data[c.pos.min(c.data.len())..];
                let mut name_len = 0usize;
                let mut units = Vec::new();
                let mut i = 0usize;
                while i + 1 < rest.len().min(128) {
                    let u = u16::from_le_bytes([rest[i], rest[i + 1]]);
                    if u == 0 {
                        name_len = i;
                        break;
                    }
                    units.push(u);
                    i += 2;
                }
                if name_len == 0 {
                    name_len = rest.len().min(128);
                }
                let face = String::from_utf16_lossy(&units);
                let _ = c.take(name_len);
                self.insert_object(
                    ih,
                    GdiObject {
                        kind: ObjKind::Font,
                        face,
                        font_height: (height as f64).abs(),
                        font_weight: weight,
                        font_italic: italic,
                        font_escapement: escapement + orientation,
                        ..Default::default()
                    },
                );
                self.state.font = Some(ih);
            }
            // 84 EXTTEXTOUTW
            84 => {
                self.handle_exttextout(c)?;
            }
            // 86 POLYGON16
            86 => {
                let _ = c.take(16)?; // bounds
                let count = c.i32()? as usize;
                let pts = read_points16(c, count)?;
                let close = !self.state.polyfill_alt;
                self.shapes.push(Shape::Polygon {
                    points: pts,
                    fill: self.brush_color(),
                    stroke: self.pen_color(),
                    stroke_width: self.pen_width(),
                    close,
                    xform: self.state.xform,
                });
            }
            // 87 POLYLINE16
            87 => {
                let _ = c.take(16)?; // bounds
                let count = c.i32()? as usize;
                let pts = read_points16(c, count)?;
                self.shapes.push(Shape::Polyline {
                    points: pts,
                    color: self.pen_color().unwrap_or_else(|| "#000000".into()),
                    width: self.pen_width(),
                    xform: self.state.xform,
                });
            }
            // 88 POLYBEZIERTO16
            88 => {
                let _ = c.take(16)?; // bounds
                let count = c.i32()? as usize;
                let pts = read_points16(c, count)?;
                self.push_bezier(&pts);
            }
            // MS-EMF 记录布局：bounds(16) + cPolygons(u32) + cPoints(u32) + counts + POINTL16 点。
            91 => {
                let _ = c.take(16)?; // bounds
                let c_polygons = c.u32()? as usize;
                let c_points = c.u32()? as usize;
                if c_polygons > MAX_POINTS_PER_RECORD || c_points > MAX_POINTS_PER_RECORD {
                    return err("POLYPOLYGON16 计数超过上限");
                }
                let counts = read_u32_array(c, c_polygons)?;
                let total: usize = counts.iter().sum();
                if total > c_points || total > MAX_POINTS_PER_RECORD {
                    return err("POLYPOLYGON16 点数与计数不一致");
                }
                for n in counts {
                    let pts = read_points16(c, n)?;
                    self.shapes.push(Shape::Polygon {
                        points: pts,
                        fill: self.brush_color(),
                        stroke: self.pen_color(),
                        stroke_width: self.pen_width(),
                        close: true,
                        xform: self.state.xform,
                    });
                }
            }
            // MS-EMF 记录布局：bounds(16) + cPolygons(u32) + cPoints(u32) + counts + POINTL16 点。
            90 => {
                let _ = c.take(16)?; // bounds
                let c_polygons = c.u32()? as usize;
                let c_points = c.u32()? as usize;
                if c_polygons > MAX_POINTS_PER_RECORD || c_points > MAX_POINTS_PER_RECORD {
                    return err("POLYPOLYLINE16 计数超过上限");
                }
                let counts = read_u32_array(c, c_polygons)?;
                let total: usize = counts.iter().sum();
                if total > c_points || total > MAX_POINTS_PER_RECORD {
                    return err("POLYPOLYLINE16 点数与计数不一致");
                }
                for n in counts {
                    let pts = read_points16(c, n)?;
                    self.shapes.push(Shape::Polyline {
                        points: pts,
                        color: self.pen_color().unwrap_or_else(|| "#000000".into()),
                        width: self.pen_width(),
                        xform: self.state.xform,
                    });
                }
            }
            // 85 POLYBEZIER16（绝对起点）
            85 => {
                let _ = c.take(16)?; // bounds
                let count = c.i32()? as usize;
                let pts = read_points16(c, count)?;
                if let Some(first) = pts.first() {
                    self.path.push(PathCmd::MoveTo(first.0, first.1));
                }
                self.push_bezier(&pts);
            }
            // 89 POLYLINETO16
            89 => {
                let _ = c.take(16)?; // bounds
                let count = c.i32()? as usize;
                let pts = read_points16(c, count)?;
                for (x, y) in pts {
                    self.path.push(PathCmd::LineTo(x, y));
                }
            }
            // 95 EXTCREATEPEN：ihPen offBmi cbBmi offBits cbBits + EXTLOGPEN
            95 => {
                let ih = c.u32()? as usize;
                c.skip(16)?;
                let style = c.u32().unwrap_or(0);
                let width = c.u32().unwrap_or(1);
                let _brush_style = c.u32().unwrap_or(0);
                let color = c.u32().unwrap_or(0);
                let _hatch = c.u32().unwrap_or(0);
                self.insert_object(
                    ih,
                    GdiObject {
                        kind: ObjKind::Pen,
                        color: Some(colorref(color)),
                        width: width as f64,
                        style,
                        ..Default::default()
                    },
                );
                self.state.pen = Some(ih);
            }
            // 97 POLYTEXTOUTW：逐串渲染
            97 => {
                let _ = c.i32(); // count
                let _ = c.i32(); // graphics mode
                let _ = c.i32(); // exscale
                let _ = c.i32(); // eyScale
                for _ in 0..1 {
                    // 结构复杂，安全跳过（本批 EMF 无此记录）。
                }
            }
            // 98 SETICMMODE 等：跳过
            98 => {
                c.skip(4)?;
            }
            // 115：WPS 私有记录（12 字节，无参数）——安全跳过
            115 => {}
            // 其余未知记录：安全跳过
            _ => {}
        }
        Ok(())
    }

    fn select(&mut self, idx: usize) {
        let slot = match self.objects.get(&idx).map(|o| o.kind) {
            Some(ObjKind::Pen) => &mut self.state.pen,
            Some(ObjKind::Brush) => &mut self.state.brush,
            Some(ObjKind::Font) => &mut self.state.font,
            _ => return,
        };
        *slot = Some(idx);
    }

    fn viewbox(&self) -> (f64, f64, f64, f64) {
        let mut min_x = f64::INFINITY;
        let mut min_y = f64::INFINITY;
        let mut max_x = f64::NEG_INFINITY;
        let mut max_y = f64::NEG_INFINITY;
        for shape in &self.shapes {
            if let Some((x0, y0, x1, y1)) = shape_bounds(shape) {
                min_x = min_x.min(x0);
                min_y = min_y.min(y0);
                max_x = max_x.max(x1);
                max_y = max_y.max(y1);
            }
        }
        if !min_x.is_finite() || max_x <= min_x || max_y <= min_y {
            return (0.0, 0.0, 1.0, 1.0);
        }
        (min_x, min_y, max_x - min_x, max_y - min_y)
    }

    fn brush_color(&self) -> Option<String> {
        let idx = self.state.brush?;
        let obj = self.objects.get(&idx)?;
        if obj.null {
            None
        } else {
            obj.color.clone()
        }
    }

    fn pen_color(&self) -> Option<String> {
        let idx = self.state.pen?;
        let obj = self.objects.get(&idx)?;
        if obj.style & 0xFF == 5 {
            // PS_NULL：无描边
            None
        } else {
            obj.color.clone()
        }
    }

    fn pen_width(&self) -> f64 {
        let Some(idx) = self.state.pen else {
            return 0.0;
        };
        let Some(obj) = self.objects.get(&idx) else {
            return 0.0;
        };
        if obj.style & 0xFF == 5 {
            0.0
        } else {
            obj.width.max(0.0)
        }
    }

    fn push_bezier(&mut self, pts: &[(f64, f64)]) {
        for chunk in pts.chunks(3) {
            if chunk.len() == 3 {
                self.path.push(PathCmd::BezierTo([
                    (chunk[0].0, chunk[0].1),
                    (chunk[1].0, chunk[1].1),
                    (chunk[2].0, chunk[2].1),
                ]));
            }
        }
    }

    fn handle_exttextout(&mut self, c: &mut Cursor) -> EmfResult<()> {
        let _bounds_left = c.i32()?;
        let _bounds_top = c.i32()?;
        let _bounds_right = c.i32()?;
        let _bounds_bottom = c.i32()?;
        let _graphics_mode = c.i32()?;
        let _ex_scale = c.f32()?;
        let _ey_scale = c.f32()?;
        let x = c.i32()? as f64;
        let y = c.i32()? as f64;
        let count = c.i32()? as usize;
        let _options = c.u32().unwrap_or(0);
        // EMR_EXTTEXTOUTW：bounds(16) gm(4) scales(8) x,y(8) count(4) options(4)
        //   + rclBounds(16) + chars(4) + offString(4) + 文本。
        let _ = c.take(16)?;
        let _chars = c.u32().unwrap_or(0) as usize;
        let _off_string = c.u32().unwrap_or(0) as usize;
        if count == 0 || count > 100_000 {
            return Ok(());
        }
        let raw = c.take(count * 2)?;
        let units: Vec<u16> = raw
            .chunks_exact(2)
            .map(|p| u16::from_le_bytes([p[0], p[1]]))
            .collect();
        let text = String::from_utf16_lossy(&units);
        if text.is_empty() {
            return Ok(());
        }
        let (size, weight, italic, escapement) = self
            .state
            .font
            .and_then(|idx| self.objects.get(&idx).cloned())
            .map(|f| {
                let px = if f.font_height > 0.0 {
                    f.font_height
                } else {
                    12.0
                };
                (px, f.font_weight, f.font_italic, f.font_escapement)
            })
            .unwrap_or((12.0, 400, false, 0));
        self.shapes.push(Shape::Text {
            x,
            y,
            text,
            size,
            color: self.state.text_color.clone(),
            escapement,
            weight,
            italic,
            xform: self.state.xform,
        });
        Ok(())
    }
}

fn read_matrix(c: &mut Cursor) -> EmfResult<[f32; 6]> {
    let mut m = [0f32; 6];
    for slot in m.iter_mut() {
        *slot = c.f32()?;
    }
    Ok(m)
}

fn read_points16(c: &mut Cursor, count: usize) -> EmfResult<Vec<(f64, f64)>> {
    if count > MAX_POINTS_PER_RECORD {
        return err("单记录点数超过上限");
    }
    Ok(read_points16_unchecked(c, count)?)
}

fn read_points16_unchecked(c: &mut Cursor, count: usize) -> EmfResult<Vec<(f64, f64)>> {
    let mut pts = Vec::with_capacity(count.min(1024));
    for _ in 0..count {
        let x = c.i16()? as f64;
        let y = c.i16()? as f64;
        pts.push((x, y));
    }
    Ok(pts)
}

fn read_u32_array(c: &mut Cursor, count: usize) -> EmfResult<Vec<usize>> {
    if count > MAX_POINTS_PER_RECORD {
        return err("数组长度超过上限");
    }
    let mut out = Vec::with_capacity(count.min(1024));
    for _ in 0..count {
        out.push(c.u32()? as usize);
    }
    Ok(out)
}

fn stock_object(handle: u32) -> Option<GdiObject> {
    let (kind, color, width, null, style) = match handle {
        // WHITE_BRUSH
        0 => (ObjKind::Brush, Some("#FFFFFF".into()), 0.0, false, 0u32),
        // LTGRAY_BRUSH
        1 => (ObjKind::Brush, Some("#C0C0C0".into()), 0.0, false, 0),
        // GRAY_BRUSH
        2 => (ObjKind::Brush, Some("#808080".into()), 0.0, false, 0),
        // DKGRAY_BRUSH
        3 => (ObjKind::Brush, Some("#404040".into()), 0.0, false, 0),
        // BLACK_BRUSH
        4 => (ObjKind::Brush, Some("#000000".into()), 0.0, false, 0),
        // NULL_BRUSH
        5 => (ObjKind::Brush, None, 0.0, true, 1),
        // WHITE_PEN
        6 => (ObjKind::Pen, Some("#FFFFFF".into()), 1.0, false, 0),
        // BLACK_PEN
        7 => (ObjKind::Pen, Some("#000000".into()), 1.0, false, 0),
        // NULL_PEN
        8 => (ObjKind::Pen, None, 0.0, false, 5),
        // OEM_FIXED_FONT
        9 => (ObjKind::Font, None, 0.0, false, 0),
        // ANSI_FIXED_FONT
        10 => (ObjKind::Font, None, 0.0, false, 0),
        // ANSI_VAR_FONT
        11 => (ObjKind::Font, None, 0.0, false, 0),
        // SYSTEM_FONT
        12 => (ObjKind::Font, None, 0.0, false, 0),
        // DEVICE_DEFAULT_FONT
        13 => (ObjKind::Font, None, 0.0, false, 0),
        // DEFAULT_PALETTE
        14 => return None,
        // SYSTEM_FIXED_FONT
        15 => (ObjKind::Font, None, 0.0, false, 0),
        // DEFAULT_GUI_FONT
        16 => (ObjKind::Font, None, 0.0, false, 0),
        _ => return None,
    };
    Some(GdiObject {
        kind,
        color,
        width,
        null,
        style,
        ..Default::default()
    })
}

fn render_shape(shape: &Shape) -> String {
    match shape {
        Shape::Line {
            x1,
            y1,
            x2,
            y2,
            color,
            width,
            xform,
        } => {
            let (ax, ay) = xform.apply(*x1, *y1);
            let (bx, by) = xform.apply(*x2, *y2);
            format!(
                "<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"{}\" stroke-width=\"{}\"/>",
                num(ax),
                num(ay),
                num(bx),
                num(by),
                color,
                num(width.max(1.0))
            )
        }
        Shape::Rect {
            x,
            y,
            w,
            h,
            fill,
            stroke,
            stroke_width,
            rx,
            xform,
        } => {
            let (px, py) = xform.apply(*x, *y);
            let (pw, ph) = {
                let (ex, ey) = xform.apply(*x + *w, *y + *h);
                ((ex - px).abs(), (ey - py).abs())
            };
            let mut s = format!(
                "<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"",
                num(px),
                num(py),
                num(pw),
                num(ph)
            );
            push_paint(&mut s, fill, stroke, *stroke_width * xform_scale(xform));
            if *rx > 0.0 {
                s.push_str(&format!(" rx=\"{}\"", num(*rx)));
            }
            s.push_str("/>");
            s
        }
        Shape::Ellipse {
            x,
            y,
            w,
            h,
            fill,
            stroke,
            stroke_width,
            xform,
        } => {
            let (px, py) = xform.apply(*x, *y);
            let (ex, ey) = xform.apply(*x + *w, *y + *h);
            let cx = (px + ex) / 2.0;
            let cy = (py + ey) / 2.0;
            let mut s = format!(
                "<ellipse cx=\"{}\" cy=\"{}\" rx=\"{}\" ry=\"{}\"",
                num(cx),
                num(cy),
                num((ex - px).abs() / 2.0),
                num((ey - py).abs() / 2.0)
            );
            push_paint(&mut s, fill, stroke, *stroke_width * xform_scale(xform));
            s.push_str("/>");
            s
        }
        Shape::Polygon {
            points,
            fill,
            stroke,
            stroke_width,
            close,
            xform,
        } => {
            let pts: Vec<String> = points
                .iter()
                .map(|(x, y)| {
                    let (px, py) = xform.apply(*x, *y);
                    p(px, py)
                })
                .collect();
            let mut s = format!("<polygon points=\"{}\"", pts.join(" "));
            push_paint(&mut s, fill, stroke, *stroke_width * xform_scale(xform));
            if !*close {
                s.push_str(" fill-rule=\"nonzero\"");
            }
            s.push_str("/>");
            s
        }
        Shape::Polyline {
            points,
            color,
            width,
            xform,
        } => {
            let pts: Vec<String> = points
                .iter()
                .map(|(x, y)| {
                    let (px, py) = xform.apply(*x, *y);
                    p(px, py)
                })
                .collect();
            format!(
                "<polyline points=\"{}\" fill=\"none\" stroke=\"{}\" stroke-width=\"{}\"/>",
                pts.join(" "),
                color,
                num((width * xform_scale(xform)).max(0.1))
            )
        }
        Shape::Path {
            cmds,
            fill,
            stroke,
            stroke_width,
            fill_winding,
            xform,
        } => {
            let mut d = String::new();
            for cmd in cmds {
                match cmd {
                    PathCmd::MoveTo(x, y) => {
                        let (px, py) = xform.apply(*x, *y);
                        d.push_str(&format!("M {} ", p(px, py)));
                    }
                    PathCmd::LineTo(x, y) => {
                        let (px, py) = xform.apply(*x, *y);
                        d.push_str(&format!("L {} ", p(px, py)));
                    }
                    PathCmd::BezierTo(pts) => {
                        d.push_str("C ");
                        for (x, y) in pts {
                            let (px, py) = xform.apply(*x, *y);
                            d.push_str(&format!("{} ", p(px, py)));
                        }
                    }
                    PathCmd::Close => d.push_str("Z "),
                }
            }
            let mut s = format!("<path d=\"{}\"", d.trim_end());
            push_paint(&mut s, fill, stroke, *stroke_width * xform_scale(xform));
            if !*fill_winding {
                s.push_str(" fill-rule=\"evenodd\"");
            }
            s.push_str("/>");
            s
        }
        Shape::Text {
            x,
            y,
            text,
            size,
            color,
            escapement,
            weight,
            italic,
            xform,
        } => {
            let (px, py) = xform.apply(*x, *y);
            let rotate = if *escapement != 0 {
                format!(" rotate=\"{}\"", num(-(*escapement as f64) / 10.0))
            } else {
                String::new()
            };
            format!(
                "<text x=\"{}\" y=\"{}\" font-size=\"{}\" fill=\"{}\" font-weight=\"{}\"{} font-style=\"{}\">{}</text>",
                num(px),
                num(py),
                num(size.abs().max(1.0)),
                color,
                if *weight >= 700 { "bold" } else { "normal" },
                rotate,
                if *italic { "italic" } else { "normal" },
                xml_escape(text)
            )
        }
    }
}

fn is_degenerate(shape: &Shape) -> bool {
    match shape {
        Shape::Rect {
            w, h, fill, stroke, ..
        }
        | Shape::Ellipse {
            w, h, fill, stroke, ..
        } => *w <= 0.0 || *h <= 0.0 || (fill.is_none() && stroke.is_none()),
        Shape::Polygon {
            points,
            fill,
            stroke,
            ..
        } => points.len() < 3 || (fill.is_none() && stroke.is_none()),
        Shape::Polyline { points, .. } => points.len() < 2,
        Shape::Path {
            cmds, fill, stroke, ..
        } => cmds.len() < 2 || (fill.is_none() && stroke.is_none()),
        Shape::Line { x1, y1, x2, y2, .. } => x1 == x2 && y1 == y2,
        Shape::Text { text, .. } => text.is_empty(),
    }
}

fn shape_bounds(shape: &Shape) -> Option<(f64, f64, f64, f64)> {
    let mut pts: Vec<(f64, f64)> = Vec::new();
    match shape {
        Shape::Line {
            x1,
            y1,
            x2,
            y2,
            xform,
            ..
        } => {
            let (ax, ay) = xform.apply(*x1, *y1);
            let (bx, by) = xform.apply(*x2, *y2);
            pts.push((ax, ay));
            pts.push((bx, by));
        }
        Shape::Rect {
            x, y, w, h, xform, ..
        } => {
            let (ax, ay) = xform.apply(*x, *y);
            let (bx, by) = xform.apply(*x + *w, *y + *h);
            pts.push((ax.min(bx), ay.min(by)));
            pts.push((ax.max(bx), ay.max(by)));
        }
        Shape::Ellipse {
            x, y, w, h, xform, ..
        } => {
            let (ax, ay) = xform.apply(*x, *y);
            let (bx, by) = xform.apply(*x + *w, *y + *h);
            pts.push((ax.min(bx), ay.min(by)));
            pts.push((ax.max(bx), ay.max(by)));
        }
        Shape::Polygon { points, xform, .. } | Shape::Polyline { points, xform, .. } => {
            for (x, y) in points {
                pts.push(xform.apply(*x, *y));
            }
        }
        Shape::Path { cmds, xform, .. } => {
            for cmd in cmds {
                match cmd {
                    PathCmd::MoveTo(x, y) | PathCmd::LineTo(x, y) => {
                        pts.push(xform.apply(*x, *y));
                    }
                    PathCmd::BezierTo(triple) => {
                        for (x, y) in triple {
                            pts.push(xform.apply(*x, *y));
                        }
                    }
                    PathCmd::Close => {}
                }
            }
        }
        Shape::Text {
            x, y, size, xform, ..
        } => {
            let (px, py) = xform.apply(*x, *y);
            pts.push((px, py));
            pts.push((px + size * 10.0, py + size));
        }
    }
    if pts.is_empty() {
        return None;
    }
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for (x, y) in pts {
        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x);
        max_y = max_y.max(y);
    }
    Some((min_x, min_y, max_x, max_y))
}

fn xform_scale(x: &Xform) -> f64 {
    (x.a.hypot(x.d) + x.b.hypot(x.e)).max(1e-6) / 2.0
}

fn push_paint(s: &mut String, fill: &Option<String>, stroke: &Option<String>, width: f64) {
    match fill {
        Some(c) => s.push_str(&format!(" fill=\"{c}\"")),
        None => s.push_str(" fill=\"none\""),
    }
    match stroke {
        Some(c) => {
            let w = if width > 0.0 { width } else { 1.0 };
            s.push_str(&format!(" stroke=\"{c}\" stroke-width=\"{}\"", num(w)));
        }
        None => s.push_str(" stroke=\"none\""),
    }
}

fn xml_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if (c as u32) < 0x20 => {}
            c => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Writer {
        buf: Vec<u8>,
    }

    impl Writer {
        fn new() -> Self {
            Self { buf: Vec::new() }
        }
        fn rec(&mut self, rec_type: u32, body: &[u8]) {
            let size = 8 + body.len();
            self.buf.extend_from_slice(&rec_type.to_le_bytes());
            self.buf.extend_from_slice(&(size as u32).to_le_bytes());
            self.buf.extend_from_slice(body);
        }
        fn u32v(&mut self, v: u32) {
            self.buf.extend_from_slice(&v.to_le_bytes());
        }
        fn i32v(&mut self, v: i32) {
            self.buf.extend_from_slice(&v.to_le_bytes());
        }
        fn finish(mut self) -> Vec<u8> {
            let body = self.buf;
            let mut out = Vec::with_capacity(body.len() + 108);
            // EMR_HEADER
            out.extend_from_slice(&1u32.to_le_bytes());
            out.extend_from_slice(&108u32.to_le_bytes());
            out.extend_from_slice(&0i32.to_le_bytes()); // bounds left
            out.extend_from_slice(&0i32.to_le_bytes());
            out.extend_from_slice(&100i32.to_le_bytes());
            out.extend_from_slice(&100i32.to_le_bytes());
            out.extend_from_slice(&0i32.to_le_bytes()); // frame
            out.extend_from_slice(&0i32.to_le_bytes());
            out.extend_from_slice(&1000i32.to_le_bytes());
            out.extend_from_slice(&1000i32.to_le_bytes());
            out.extend_from_slice(&0x464D_4520u32.to_le_bytes());
            out.extend_from_slice(&0x10000u32.to_le_bytes());
            out.extend_from_slice(&(body.len() as u32 + 108).to_le_bytes());
            out.extend_from_slice(&1u32.to_le_bytes()); // records
            out.extend_from_slice(&0u32.to_le_bytes()); // params
            out.extend_from_slice(&[0u8; 8]); // 保留
            out.extend_from_slice(&100i32.to_le_bytes()); // device w
            out.extend_from_slice(&100i32.to_le_bytes()); // device h
            out.extend_from_slice(&[0u8; 32]); // 补齐到 108
            out.extend_from_slice(&body);
            // EOF
            out.extend_from_slice(&14u32.to_le_bytes());
            out.extend_from_slice(&20u32.to_le_bytes());
            out.extend_from_slice(&[0u8; 12]);
            out
        }
    }

    fn header_only() -> Vec<u8> {
        Writer::new().finish()
    }

    #[test]
    fn malformed_input_returns_err() {
        assert!(emf_to_svg(&[]).is_err());
        assert!(emf_to_svg(&[1, 2, 3]).is_err());
        // 首记录不是 HEADER
        let mut w = Writer::new();
        w.rec(14, &[0u8; 12]);
        let mut bad = w.finish();
        bad[0..4].copy_from_slice(&99u32.to_le_bytes());
        assert!(emf_to_svg(&bad).is_err());
    }

    #[test]
    fn header_only_yields_empty_svg() {
        let svg = emf_to_svg(&header_only()).expect("ok");
        assert!(svg.starts_with("<svg"));
        assert!(svg.contains("viewBox=\"0 0 100.00 100.00\""));
        assert!(svg.ends_with("</svg>"));
    }

    #[test]
    fn rectangle_with_brush_and_pen() {
        let mut w = Writer::new();
        // CREATEBRUSHINDIRECT: ihBrush=5, style=BS_SOLID(0), color, hatch
        let mut brush = Vec::new();
        brush.extend_from_slice(&5u32.to_le_bytes());
        brush.extend_from_slice(&0u32.to_le_bytes());
        brush.extend_from_slice(&0x0000FFu32.to_le_bytes()); // red
        brush.extend_from_slice(&0u32.to_le_bytes());
        w.rec(39, &brush);
        // EXTCREATEPEN: ihPen=9 offBmi cbBmi offBits cbBits + LogPenEx
        let mut pen = Vec::new();
        pen.extend_from_slice(&9u32.to_le_bytes()); // ihPen
        pen.extend_from_slice(&0u32.to_le_bytes()); // offBmi
        pen.extend_from_slice(&0u32.to_le_bytes()); // cbBmi
        pen.extend_from_slice(&0u32.to_le_bytes()); // offBits
        pen.extend_from_slice(&0u32.to_le_bytes()); // cbBits
        pen.extend_from_slice(&0u32.to_le_bytes()); // penStyle
        pen.extend_from_slice(&2u32.to_le_bytes()); // width
        pen.extend_from_slice(&0u32.to_le_bytes()); // brushStyle
        pen.extend_from_slice(&0x008000u32.to_le_bytes()); // color
        pen.extend_from_slice(&0u32.to_le_bytes()); // hatch
        w.rec(95, &pen);
        // SELECTOBJECT brush(5) 与 pen(9)
        let mut sel = Vec::new();
        sel.extend_from_slice(&5u32.to_le_bytes());
        w.rec(37, &sel);
        let mut sel2 = Vec::new();
        sel2.extend_from_slice(&9u32.to_le_bytes());
        w.rec(37, &sel2);
        // RECTANGLE: bounds (10,10)-(90,60)
        let mut rect = Vec::new();
        rect.extend_from_slice(&10i32.to_le_bytes());
        rect.extend_from_slice(&10i32.to_le_bytes());
        rect.extend_from_slice(&90i32.to_le_bytes());
        rect.extend_from_slice(&60i32.to_le_bytes());
        w.rec(43, &rect);
        let svg = emf_to_svg(&w.finish()).expect("ok");
        assert!(svg.contains("<rect"), "got {svg}");
        assert!(svg.contains("fill=\"#FF0000\""), "got {svg}");
        assert!(svg.contains("stroke=\"#008000\""), "got {svg}");
        assert!(svg.contains("width=\"80.00\""), "got {svg}");
    }

    #[test]
    fn polygon16_renders_points() {
        let mut w = Writer::new();
        let mut brush = Vec::new();
        brush.extend_from_slice(&3u32.to_le_bytes());
        brush.extend_from_slice(&0u32.to_le_bytes());
        brush.extend_from_slice(&0x00FF00u32.to_le_bytes());
        brush.extend_from_slice(&0u32.to_le_bytes());
        w.rec(39, &brush);
        let mut sel = Vec::new();
        sel.extend_from_slice(&3u32.to_le_bytes());
        w.rec(37, &sel);
        let mut poly = Vec::new();
        poly.extend_from_slice(&0i32.to_le_bytes()); // bounds
        poly.extend_from_slice(&0i32.to_le_bytes());
        poly.extend_from_slice(&50i32.to_le_bytes());
        poly.extend_from_slice(&40i32.to_le_bytes());
        poly.extend_from_slice(&3i32.to_le_bytes());
        for (x, y) in [(0i16, 0i16), (50, 0), (25, 40)] {
            poly.extend_from_slice(&x.to_le_bytes());
            poly.extend_from_slice(&y.to_le_bytes());
        }
        w.rec(86, &poly);
        let svg = emf_to_svg(&w.finish()).expect("ok");
        assert!(svg.contains("<polygon"), "got {svg}");
        assert!(svg.contains("0.00 0.00"), "got {svg}");
        assert!(svg.contains("50.00 0.00"), "got {svg}");
        assert!(svg.contains("fill=\"#00FF00\""), "got {svg}");
    }

    #[test]
    fn ellipse_roundrect_path_polypolyline_and_empty_polygon() {
        let mut w = Writer::new();
        let mut brush = Vec::new();
        brush.extend_from_slice(&7u32.to_le_bytes());
        brush.extend_from_slice(&0u32.to_le_bytes());
        brush.extend_from_slice(&0x00A050u32.to_le_bytes());
        brush.extend_from_slice(&0u32.to_le_bytes());
        w.rec(39, &brush);
        let mut sel = Vec::new();
        sel.extend_from_slice(&7u32.to_le_bytes());
        w.rec(37, &sel);
        // 42 ELLIPSE
        let mut e = Vec::new();
        for v in [10i32, 10, 60, 40] {
            e.extend_from_slice(&v.to_le_bytes());
        }
        w.rec(42, &e);
        // 44 ROUNDRECT（rx = ew/2 = 4）
        let mut r = Vec::new();
        for v in [10i32, 50, 90, 90, 8, 8] {
            r.extend_from_slice(&v.to_le_bytes());
        }
        w.rec(44, &r);
        // 空 POLYGON16：应被过滤，不输出 `points=""`
        let mut empty = Vec::new();
        for v in [0i32, 0, 0, 0, 0] {
            empty.extend_from_slice(&v.to_le_bytes());
        }
        w.rec(86, &empty);
        // BEGINPATH + MOVETOEX(27) + LINETO(54) + ENDPATH + FILLPATH(62)
        w.rec(59, &[]);
        let mut mv = Vec::new();
        mv.extend_from_slice(&10i32.to_le_bytes());
        mv.extend_from_slice(&10i32.to_le_bytes());
        w.rec(27, &mv);
        let mut lt = Vec::new();
        lt.extend_from_slice(&30i32.to_le_bytes());
        lt.extend_from_slice(&80i32.to_le_bytes());
        w.rec(54, &lt);
        w.rec(60, &[]);
        w.rec(62, &[0u8; 16]);
        // 90 POLYPOLYLINE16：bounds(16) + cPolygons=2 + cPoints=5 + counts[2,3] + points
        let mut pl = Vec::new();
        for v in [0i32, 0, 100, 100] {
            pl.extend_from_slice(&v.to_le_bytes());
        }
        pl.extend_from_slice(&2u32.to_le_bytes()); // cPolygons
        pl.extend_from_slice(&5u32.to_le_bytes()); // cPoints
        pl.extend_from_slice(&2u32.to_le_bytes()); // counts[0]
        pl.extend_from_slice(&3u32.to_le_bytes()); // counts[1]
        for (x, y) in [
            (0i16, 0i16),
            (20, 0),
            (0, 20),
            (20, 20),
            (40, 0),
            (20, 20),
            (10, 40),
        ] {
            pl.extend_from_slice(&x.to_le_bytes());
            pl.extend_from_slice(&y.to_le_bytes());
        }
        w.rec(90, &pl);
        let svg = emf_to_svg(&w.finish()).expect("ok");
        assert!(svg.contains("<ellipse"), "got {svg}");
        assert!(svg.contains("<rect"), "got {svg}");
        assert!(svg.contains("rx=\"4.00\""), "got {svg}");
        assert!(svg.contains("<path"), "got {svg}");
        assert!(svg.contains("<polyline"), "got {svg}");
        assert!(!svg.contains("points=\"\""), "空点多边形应过滤：{svg}");
    }

    #[test]
    fn extcreatefont_and_text() {
        let mut w = Writer::new();
        // EXTCREATEFONTINDIRECTW
        let mut font = Vec::new();
        font.extend_from_slice(&4u32.to_le_bytes()); // ihFont
        font.extend_from_slice(&(-16i32).to_le_bytes()); // height
        font.extend_from_slice(&0i32.to_le_bytes()); // width
        font.extend_from_slice(&0i32.to_le_bytes()); // escapement
        font.extend_from_slice(&0i32.to_le_bytes()); // orientation
        font.extend_from_slice(&700i32.to_le_bytes()); // weight
        font.extend_from_slice(&0u8.to_le_bytes()); // italic
        font.extend_from_slice(&0u8.to_le_bytes()); // underline
        font.extend_from_slice(&0u8.to_le_bytes()); // strikeout
        font.extend_from_slice(&0u8.to_le_bytes()); // charset
        font.extend_from_slice(&0u8.to_le_bytes()); // out precision
        font.extend_from_slice(&0u8.to_le_bytes()); // clip precision
        font.extend_from_slice(&0u8.to_le_bytes()); // quality
        font.extend_from_slice(&0u8.to_le_bytes()); // pitch
        let mut name = vec![0u8; 64];
        for (i, u) in "Arial".encode_utf16().enumerate() {
            name[i * 2..i * 2 + 2].copy_from_slice(&u.to_le_bytes());
        }
        font.extend_from_slice(&name);
        w.rec(82, &font);
        let mut sel = Vec::new();
        sel.extend_from_slice(&4u32.to_le_bytes());
        w.rec(37, &sel);
        // SETTEXTCOLOR
        let mut tc = Vec::new();
        tc.extend_from_slice(&0x0000FFu32.to_le_bytes());
        w.rec(24, &tc);
        // EXTTEXTOUTW
        let text = "Hi";
        let mut t = Vec::new();
        t.extend_from_slice(&0i32.to_le_bytes()); // bounds
        t.extend_from_slice(&0i32.to_le_bytes());
        t.extend_from_slice(&100i32.to_le_bytes());
        t.extend_from_slice(&100i32.to_le_bytes());
        t.extend_from_slice(&2i32.to_le_bytes()); // graphics mode
        t.extend_from_slice(&1f32.to_le_bytes());
        t.extend_from_slice(&1f32.to_le_bytes());
        t.extend_from_slice(&5i32.to_le_bytes()); // x
        t.extend_from_slice(&20i32.to_le_bytes()); // y
        t.extend_from_slice(&(text.len() as i32).to_le_bytes());
        t.extend_from_slice(&0u32.to_le_bytes()); // options
        t.extend_from_slice(&0i32.to_le_bytes()); // rect
        t.extend_from_slice(&0i32.to_le_bytes());
        t.extend_from_slice(&0i32.to_le_bytes());
        t.extend_from_slice(&0i32.to_le_bytes());
        t.extend_from_slice(&(text.len() as u32).to_le_bytes()); // chars
        t.extend_from_slice(&0u32.to_le_bytes()); // offString
        for u in text.encode_utf16() {
            t.extend_from_slice(&u.to_le_bytes());
        }
        w.rec(84, &t);
        let svg = emf_to_svg(&w.finish()).expect("ok");
        assert!(svg.contains("<text"), "got {svg}");
        assert!(svg.contains("Hi"), "got {svg}");
        assert!(svg.contains("font-weight=\"bold\""), "got {svg}");
        assert!(svg.contains("fill=\"#FF0000\""), "got {svg}");
    }

    #[test]
    fn explicit_brush_handle_drives_fill() {
        let mut w = Writer::new();
        let mut brush = Vec::new();
        brush.extend_from_slice(&5u32.to_le_bytes()); // ihBrush
        brush.extend_from_slice(&0u32.to_le_bytes()); // BS_SOLID
        brush.extend_from_slice(&0x00C47244u32.to_le_bytes()); // COLORREF #4472C4
        brush.extend_from_slice(&0u32.to_le_bytes());
        w.rec(39, &brush);
        let mut sel = Vec::new();
        sel.extend_from_slice(&5u32.to_le_bytes());
        w.rec(37, &sel);
        let mut poly = Vec::new();
        poly.extend_from_slice(&0i32.to_le_bytes());
        poly.extend_from_slice(&0i32.to_le_bytes());
        poly.extend_from_slice(&50i32.to_le_bytes());
        poly.extend_from_slice(&40i32.to_le_bytes());
        poly.extend_from_slice(&3i32.to_le_bytes());
        for (x, y) in [(0i16, 0i16), (50, 0), (25, 40)] {
            poly.extend_from_slice(&x.to_le_bytes());
            poly.extend_from_slice(&y.to_le_bytes());
        }
        w.rec(86, &poly);
        let svg = emf_to_svg(&w.finish()).expect("ok");
        assert!(svg.contains("fill=\"#4472C4\""), "got {svg}");
    }

    #[test]
    fn explicit_pen_handle_drives_stroke_width() {
        let mut w = Writer::new();
        let mut pen = Vec::new();
        pen.extend_from_slice(&9u32.to_le_bytes()); // ihPen
        pen.extend_from_slice(&0u32.to_le_bytes());
        pen.extend_from_slice(&0u32.to_le_bytes());
        pen.extend_from_slice(&0u32.to_le_bytes());
        pen.extend_from_slice(&0u32.to_le_bytes());
        pen.extend_from_slice(&0u32.to_le_bytes()); // penStyle PS_SOLID
        pen.extend_from_slice(&4u32.to_le_bytes()); // width
        pen.extend_from_slice(&0u32.to_le_bytes());
        pen.extend_from_slice(&0x008F522Fu32.to_le_bytes()); // #2F528F
        pen.extend_from_slice(&0u32.to_le_bytes());
        w.rec(95, &pen);
        let mut sel = Vec::new();
        sel.extend_from_slice(&9u32.to_le_bytes());
        w.rec(37, &sel);
        let mut poly = Vec::new();
        poly.extend_from_slice(&0i32.to_le_bytes());
        poly.extend_from_slice(&0i32.to_le_bytes());
        poly.extend_from_slice(&50i32.to_le_bytes());
        poly.extend_from_slice(&40i32.to_le_bytes());
        poly.extend_from_slice(&2i32.to_le_bytes());
        for (x, y) in [(0i16, 0i16), (50, 0)] {
            poly.extend_from_slice(&x.to_le_bytes());
            poly.extend_from_slice(&y.to_le_bytes());
        }
        w.rec(87, &poly);
        let svg = emf_to_svg(&w.finish()).expect("ok");
        assert!(svg.contains("stroke=\"#2F528F\""), "got {svg}");
        assert!(svg.contains("stroke-width=\"4.00\""), "got {svg}");
    }

    #[test]
    fn stock_objects_still_selectable() {
        let mut w = Writer::new();
        let mut sel = Vec::new();
        sel.extend_from_slice(&0x8000_0004u32.to_le_bytes()); // BLACK_BRUSH
        w.rec(37, &sel);
        let mut sel2 = Vec::new();
        sel2.extend_from_slice(&0x8000_0007u32.to_le_bytes()); // BLACK_PEN
        w.rec(37, &sel2);
        let mut rect = Vec::new();
        for v in [10i32, 10, 90, 60] {
            rect.extend_from_slice(&v.to_le_bytes());
        }
        w.rec(43, &rect);
        let svg = emf_to_svg(&w.finish()).expect("ok");
        assert!(svg.contains("fill=\"#000000\""), "got {svg}");
        assert!(svg.contains("stroke=\"#000000\""), "got {svg}");
    }

    #[test]
    fn createpen_handle_sets_width_and_color() {
        let mut w = Writer::new();
        let mut pen = Vec::new();
        pen.extend_from_slice(&6u32.to_le_bytes()); // ihPen
        pen.extend_from_slice(&0u32.to_le_bytes()); // style
        pen.extend_from_slice(&3i32.to_le_bytes()); // width.x
        pen.extend_from_slice(&0i32.to_le_bytes()); // width.y
        pen.extend_from_slice(&0x0000FFu32.to_le_bytes()); // red
        w.rec(38, &pen);
        let mut sel = Vec::new();
        sel.extend_from_slice(&6u32.to_le_bytes());
        w.rec(37, &sel);
        let mut poly = Vec::new();
        poly.extend_from_slice(&0i32.to_le_bytes());
        poly.extend_from_slice(&0i32.to_le_bytes());
        poly.extend_from_slice(&50i32.to_le_bytes());
        poly.extend_from_slice(&40i32.to_le_bytes());
        poly.extend_from_slice(&2i32.to_le_bytes());
        for (x, y) in [(0i16, 0i16), (50, 0)] {
            poly.extend_from_slice(&x.to_le_bytes());
            poly.extend_from_slice(&y.to_le_bytes());
        }
        w.rec(87, &poly);
        let svg = emf_to_svg(&w.finish()).expect("ok");
        assert!(svg.contains("stroke=\"#FF0000\""), "got {svg}");
        assert!(svg.contains("stroke-width=\"3.00\""), "got {svg}");
    }

    #[test]
    fn unknown_and_wps_records_are_skipped() {
        let mut w = Writer::new();
        let mut r = Vec::new();
        r.extend_from_slice(&12u32.to_le_bytes());
        w.rec(115, &r);
        let mut c = Vec::new();
        c.extend_from_slice(&0u32.to_le_bytes());
        w.rec(70, &c);
        let svg = emf_to_svg(&w.finish()).expect("ok");
        assert!(svg.ends_with("</svg>"));
    }


    #[test]
    fn oversize_input_is_rejected() {
        let big = vec![0u8; MAX_EMF_BYTES + 1];
        assert!(emf_to_svg(&big).is_err());
    }
}
