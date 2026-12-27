mod ai_agent;
mod commands;
mod competitor_theme;
mod config;
mod document_service;
mod docx_viewer;
mod drawio_viewer;
mod emf;
mod errors;
mod evidence;
mod excalidraw_image;
mod excalidraw_markdown;
mod excalidraw_viewer;
mod extension_packages;
mod extensions;
mod festival;
mod fonts;
mod image_preview;
mod index;
mod lamp;
mod media_protocol;
mod plugin_sandbox;
mod pptx_hifi;
mod pptx_viewer;
mod sources;
mod suggestion;
mod surfaces;
mod types;
mod validation;
mod xlsx_viewer;
mod xmind_viewer;

use commands::ai_agent_cmd::{agent_cancel, run_agent_turn};
use commands::browser_cmd::{
    browser_action_exec, browser_action_probe, browser_back, browser_clear_site_data,
    browser_close, browser_extract, browser_favicon, browser_find, browser_forward, browser_hide,
    browser_navigate, browser_open, browser_open_external, browser_reload, browser_set_bounds,
    browser_show, browser_show_history_window,
};
use commands::browser_history::{
    browser_history_clear, browser_history_list, browser_history_remove,
};
use commands::browser_probe::{browser_probe_exempt, browser_probe_popups, browser_probe_sink};
use commands::config_cmd::{
    clear_data, create_migration_snapshot, delete_api_key, get_api_key, list_config_snapshots,
    list_extensions, list_migration_snapshots, list_system_fonts, load_config,
    restore_config_snapshot, restore_migration_snapshot, restore_surface_snapshot, save_config,
    save_surface_override, set_api_key,
};
use commands::directory::{flatten_files, get_file_info, list_media_in_dir, read_directory};
use commands::file::{
    copy_file_to_clipboard, import_media_bytes, import_media_file, move_file, open_file,
    open_file_direct, open_file_external, pick_folder, read_file_base64, reveal_in_finder,
    save_as_file, save_binary_as_file, save_file,
};
use commands::recent::list_recent_documents;
use commands::search::search_documents;
use commands::translate::{stop_translation, translate_text};
use competitor_theme::{
    import_competitor_theme, import_competitor_theme_and_activate, pick_competitor_theme_source,
    preview_competitor_theme_cmd,
};
use extension_packages::{
    apply_profile, delete_profile, export_migration_package, export_profile_package,
    generate_extension_package, import_extension_package, import_migration_package,
    import_profile_package, list_extension_packages, list_profile_snapshots, list_profiles,
    package_extension_package, pick_extension_source, pick_migration_source,
    preview_migration_import, preview_profile_import, read_extension_skill,
    remove_extension_package, restore_profile_snapshot, set_active_profile, set_active_theme,
    set_extension_package_enabled, skill_injection_summary, validate_extension_package,
};

/// Register a media path for the media:// preview protocol (called by the frontend).
#[tauri::command]
fn register_media_path(path: String) {
    media_protocol::register_media_path(path);
}

#[tauri::command]
fn load_surfaces(app: tauri::AppHandle) -> Vec<surfaces::SurfaceLoad> {
    surfaces::load_all(&config::config_base(&app))
}

/// #2079: 主窗口原生层栈铺底色（NSWindow + WKWebView under-page + webview
/// 自身 layer + 容器链）。窗口 grow/全屏时新暴露区域显示 under-page 色，它
/// 默认跟随系统深色外观（=黑），且 WebKit 不从页面 CSS 推导——必须原生
/// 显式设置。setup 阶段先铺默认纸色（页面首次绘制前的间隙不再露黑），主题
/// 切换时由 set_window_underpage_color command 以当前 --app-bg 重铺。
/// macOS 12+ 公开 API + wry transparent 同款私有 KVC；非 macOS no-op。
/// 原生不透明底板：置于 contentView 最底层（所有 webview 之下），铺当前
/// 主题色。实时 resize 时 AppKit 同步改 frame，合成器尚未提交新瓦片的那块
/// 缝隙由这块底板兜住，绝不透出 window-server 黑。幂等：按 tag 查找，已
/// 存在则只更新颜色/frame，不重复创建。
#[cfg(target_os = "macos")]
static BACKDROP_VIEW: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

#[cfg(target_os = "macos")]
unsafe fn paint_backdrop(wk: cocoa::base::id, cg: cocoa::base::id) {
    use cocoa::base::{id, nil};
    use objc::sel;
    use objc::sel_impl;
    use std::sync::atomic::Ordering;
    let content_view: id = objc::msg_send![wk, superview];
    if content_view.is_null() {
        return;
    }
    // AppKit NSView 没有 setTag:（tag 只读），用进程级原子指针记住底板。
    let cached = BACKDROP_VIEW.load(Ordering::Acquire) as id;
    let cached_sup: id = if cached.is_null() {
        std::ptr::null_mut()
    } else {
        objc::msg_send![cached, superview]
    };
    let backdrop: id = if !cached_sup.is_null() {
        let bounds: core_graphics::geometry::CGRect = objc::msg_send![content_view, bounds];
        let _: () = objc::msg_send![cached, setFrame: bounds];
        cached
    } else {
        let cls = objc::class!(NSView);
        let view: id = objc::msg_send![cls, alloc];
        let bounds: core_graphics::geometry::CGRect = objc::msg_send![content_view, bounds];
        let view: id = objc::msg_send![view, initWithFrame: bounds];
        let _: () = objc::msg_send![view, setWantsLayer: true];
        // NSViewAutoresizingFlexibleWidth | NSViewAutoresizingFlexibleHeight
        let _: () = objc::msg_send![view, setAutoresizingMask: 18usize];
        // NSWindowBelow = -1：插到所有既有 subview 之下，绝不遮挡 webview。
        let _: () = objc::msg_send![
            content_view,
            addSubview: view
            positioned: -1i64
            relativeTo: nil
        ];
        BACKDROP_VIEW.store(view as usize, Ordering::Release);
        view
    };
    let layer: id = objc::msg_send![backdrop, layer];
    if !layer.is_null() {
        let _: () = objc::msg_send![layer, setBackgroundColor: cg];
    }
}

#[cfg(target_os = "macos")]
fn paint_main_window_layers(app: &tauri::AppHandle, r: u8, g: u8, b: u8) -> Result<(), String> {
    use tauri::Manager;
    let window_color = tauri::window::Color(r, g, b, 255);
    // BR-10 之后主窗口挂着 label≠main 的子 webview（浏览器页签），
    // is_webview_window 变 false → get_webview_window("main") 恒为 None；
    // 底色属 webview 视觉，改走 webview 级句柄（主 webview label=main 仍在）。
    let main = app
        .get_webview("main")
        .ok_or_else(|| "main webview not found".to_string())?;
    main.set_background_color(Some(window_color))
        .map_err(|e| e.to_string())?;
    use cocoa::appkit::NSColor;
    use cocoa::base::id;
    use objc::sel;
    use objc::sel_impl;
    use std::ptr::null_mut;
    main.with_webview(move |platform| {
        unsafe {
            let wk: id = platform.inner() as id;
            if wk.is_null() {
                eprintln!("[2079] under-page: WKWebView handle 为空");
                return;
            }
            // 类方法：cocoa trait 的首个参数是接收者，类级构造传 null。
            let paper = NSColor::colorWithRed_green_blue_alpha_(
                null_mut(),
                r as f64 / 255.0,
                g as f64 / 255.0,
                b as f64 / 255.0,
                1.0,
            );
            let _: () = objc::msg_send![wk, setUnderPageBackgroundColor: paper];
            // NSWindow 自身底色：窗口 grow/全屏/下沉恢复时新暴露区由它兜底。
            // 系统默认 windowBackgroundColor 在深色外观下近黑，且 WebKit 不
            // 从页面 CSS 推导——必须显式铺当前主题纸色/暗色。
            let ns_window: id = objc::msg_send![wk, window];
            if !ns_window.is_null() {
                let _: () = objc::msg_send![ns_window, setBackgroundColor: paper];
            }
            // WKWebView 自身 layer 的底色：不透明 CALayer 的未绘制区显示
            // 它自己的层背景（默认 nil = 黑）。resize 暴露区正是「合成器
            // 还没提交新瓦片」的那块——容器层铺色盖不住 webview 自己。
            // CALayer setBackgroundColor: 收的是 CGColorRef，不是 NSColor。
            // 传 NSColor 是类型错误（objc 消息发送不做类型检查，静默无效/
            // 未定义行为）——round-10 黑边根因。统一转 CGColor 后再铺。
            let cg: id = objc::msg_send![paper, CGColor];
            let _: () = objc::msg_send![wk, setWantsLayer: true];
            let wk_layer: id = objc::msg_send![wk, layer];
            if !wk_layer.is_null() {
                let _: () = objc::msg_send![wk_layer, setBackgroundColor: cg];
            }
            // 私有 KVC（wry transparent feature 同款语义，post-creation
            // 是否生效因 WebKit 版本而异，失败静默）：让 WebKit 不自绘
            // 默认底，under-page 与 layer 底色已双保险。
            let no: id = objc::msg_send![objc::class!(NSNumber), numberWithBool: false];
            let key: id = objc::msg_send![objc::class!(NSString), stringWithUTF8String: b"drawsBackground\0".as_ptr() as *const std::os::raw::c_char];
            let _: () = objc::msg_send![wk, setValue: no forKey: key];
            // 宿主容器链（父视图向上到 contentView）：兜住 webview 之外的
            // 暴露缝隙。
            let mut cursor: id = wk;
            loop {
                let sup: id = objc::msg_send![cursor, superview];
                if sup.is_null() {
                    break;
                }
                let _: () = objc::msg_send![sup, setWantsLayer: true];
                let layer: id = objc::msg_send![sup, layer];
                if !layer.is_null() {
                    let _: () = objc::msg_send![layer, setBackgroundColor: cg];
                }
                cursor = sup;
            }
            paint_backdrop(wk, cg);
            eprintln!("[2079] 层栈底色已铺: #{r:02x}{g:02x}{b:02x}");
        }
    })
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn paint_main_window_layers(_app: &tauri::AppHandle, _r: u8, _g: u8, _b: u8) -> Result<(), String> {
    Ok(())
}

/// #2079: 前端 applyTheme 时传入当前主题解析出的 --app-bg（"#rrggbb"），
/// 原生层栈随主题实时重铺。子 webview（浏览器页签）各自是独立 WKWebView，
/// 一并重铺，否则主题切换后新暴露区仍是旧底色。
#[tauri::command]
fn set_window_underpage_color(app: tauri::AppHandle, color: String) -> Result<(), String> {
    let hex = color.trim().trim_start_matches('#');
    if hex.len() != 6 {
        return Err(format!("invalid color: {color}"));
    }
    let r = u8::from_str_radix(&hex[0..2], 16).map_err(|e| e.to_string())?;
    let g = u8::from_str_radix(&hex[2..4], 16).map_err(|e| e.to_string())?;
    let b = u8::from_str_radix(&hex[4..6], 16).map_err(|e| e.to_string())?;
    commands::browser_cmd::set_app_bg_rgb(r, g, b);
    commands::browser_cmd::repaint_all_child_webviews();
    paint_main_window_layers(&app, r, g, b)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .register_uri_scheme_protocol("media", |_ctx, request| {
            media_protocol::media_protocol_handler(request)
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .menu(|handle| {
            use tauri::menu::{Menu, MenuItem, Submenu};
            // 菜单项保留点击入口；快捷键由 global_shortcut 提供
            // （macOS WKWebView 聚焦时菜单 accelerator 不触发 key equivalent）
            let zoom_in = MenuItem::with_id(handle, "preview-zoom-in", "放大", true, None::<&str>)?;
            let zoom_out =
                MenuItem::with_id(handle, "preview-zoom-out", "缩小", true, None::<&str>)?;
            let zoom_reset =
                MenuItem::with_id(handle, "preview-zoom-reset", "实际大小", true, None::<&str>)?;
            let view =
                Submenu::with_items(handle, "视图", true, &[&zoom_in, &zoom_out, &zoom_reset])?;
            let settings = MenuItem::with_id(handle, "open-settings", "设置…", true, None::<&str>)?;
            let mut menu = Menu::default(handle)?;
            menu.append(&view)?;
            menu.append(&settings)?;
            Ok(menu)
        })
        .on_window_event(|window, event| {
            // 窗口销毁取证（仅 dev）：诊断「启动完成但无窗口」——主窗口
            // 在 setup 后 5 秒内从注册表消失，此处指认 Destroyed/CloseRequested。
            #[cfg(debug_assertions)]
            match event {
                tauri::WindowEvent::Destroyed => {
                    eprintln!("[window] Destroyed label={}", window.label());
                }
                tauri::WindowEvent::CloseRequested { .. } => {
                    eprintln!(
                        "[window] CloseRequested label={}",
                        window.label()
                    );
                }
                _ => {}
            }
        })
        .on_menu_event(|app, event| {            use tauri::Emitter;
            let id = event.id();
            if id == "open-settings" {
                let _ = app.emit("open-settings", ());
                return;
            }
            let delta = if id == "preview-zoom-in" {
                1
            } else if id == "preview-zoom-out" {
                -1
            } else if id == "preview-zoom-reset" {
                0
            } else {
                return;
            };
            let _ = app.emit("preview-scale", delta);
        })
        .setup(|app| {
            use tauri::webview::WebviewWindowBuilder;
            use tauri::Manager;
            use tauri::WebviewUrl;


            // 窗口探针（仅 dev）：确认主窗口是否随 conf 创建成功（诊断
            // 「启动完成但无窗口」——零窗口 = conf 窗口未建成）。
            #[cfg(debug_assertions)]
            {
                eprintln!(
                    "[window] setup: main window exists={} overlay exists={}",
                    app.get_window("main").is_some(),
                    app.get_window("overlay").is_some()
                );
                // 主窗口生命周期监视：setup 时存在、5s 兜底时消失——抓销毁时刻。
                let watch_handle = app.handle().clone();
                std::thread::spawn(move || {
                    for i in 1..=30 {
                        std::thread::sleep(std::time::Duration::from_millis(200));
                        use tauri::Manager;
                        eprintln!(
                            "[window] t+{}ms main={} overlay={}",
                            i * 200,
                            watch_handle.get_window("main").is_some(),
                            watch_handle.get_window("overlay").is_some()
                        );
                    }
                });
            }

            // Create overlay window (hidden initially, no decorations, always on top)
            let overlay = WebviewWindowBuilder::new(
                app,
                "overlay",
                WebviewUrl::App("index.html?window=overlay".into()),
            )
            .title("")
            .decorations(false)
            .always_on_top(true)
            .inner_size(420.0, 500.0)
            .min_inner_size(320.0, 280.0)
            .visible(false)
            .skip_taskbar(true)
            .build()
            .expect("failed to create overlay window");

            // 全局历史原生小窗（BR-8，browser-batch3-resources）：DOM 浮层会被
            // 浏览器子 webview（原生层）盖住，⌘Y 对话框升级为独立窗口——独立
            // NSWindow 恒在宿主子视图之上。隐藏创建，⌘Y 时定位到主窗口内容区
            // 中央并显示（browser_show_history_window）。
            let browser_history_window = WebviewWindowBuilder::new(
                app,
                "browser-history",
                WebviewUrl::App("index.html?window=history".into()),
            )
            .title("全局历史")
            // 与主窗口同款（Overlay 标题栏 + 隐藏标题）：系统圆角 + 可拖动，
            // 规避无边框窗口无系统圆角的问题（WKWebView 跨进程合成层不吃
            // 宿主 layer 裁剪，透明+layer 圆角方案实测失效）。
            // title_bar_style / hidden_title 仅 macOS 提供（tauri cfg 门控）。
            .decorations(true)
            .inner_size(400.0, 460.0)
            .min_inner_size(320.0, 360.0)
            .visible(false)
            .skip_taskbar(true)
            .background_color(tauri::window::Color(0xf7, 0xf7, 0xf6, 255));

            #[cfg(target_os = "macos")]
            let browser_history_window = browser_history_window
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true);

            let browser_history_window = browser_history_window
                .build()
                .expect("failed to create browser-history window");

            // 历史小窗随行全屏 Space（主窗口全屏时不脱离，BR-8 真机反馈）。
            #[cfg(target_os = "macos")]
            {
                use cocoa::base::id;
                use objc::sel;
                use objc::sel_impl;
                use raw_window_handle::HasWindowHandle;
                if let Ok(handle) = browser_history_window.window_handle() {
                    if let raw_window_handle::RawWindowHandle::AppKit(h) = handle.as_raw() {
                        let ns_view: id = h.ns_view.as_ptr() as id;
                        let ns_window: id = unsafe { objc::msg_send![ns_view, window] };
                        if !ns_window.is_null() {
                            unsafe {
                                // CanJoinAllSpaces = 1<<0，FullScreenAuxiliary = 1<<8
                                //（cocoa bitflags 常量未直接导出，按位值书写）。
                                let behavior: i64 = 1 | (1 << 8);
                                let _: () = objc::msg_send![
                                    ns_window,
                                    setCollectionBehavior: behavior
                                ];
                                #[cfg(debug_assertions)]
                                {
                                    let read_back: i64 =
                                        objc::msg_send![ns_window, collectionBehavior];
                                    eprintln!(
                                        "[window] history collectionBehavior set={behavior:#x} read_back={read_back:#x}"
                                    );
                                }
                                // Overlay 标题栏的交通灯按钮悬浮盖住搜索框，
                                // 隐藏（关闭走 Esc/清空，拖动经标题栏保留）。
                                for kind in [
                                    cocoa::appkit::NSWindowButton::NSWindowCloseButton,
                                    cocoa::appkit::NSWindowButton::NSWindowMiniaturizeButton,
                                    cocoa::appkit::NSWindowButton::NSWindowZoomButton,
                                ] {
                                    let btn: id = objc::msg_send![
                                        ns_window,
                                        standardWindowButton: kind
                                    ];
                                    if !btn.is_null() {
                                        let _: () = objc::msg_send![btn, setHidden: true];
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Register global shortcut Cmd+Shift+. to toggle overlay
            use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers};
            let handle = app.handle().clone();
            let shortcut = tauri_plugin_global_shortcut::Shortcut::new(
                Some(Modifiers::META | Modifiers::SHIFT),
                Code::Period,
            );
            app.global_shortcut()
                .on_shortcut(shortcut, move |_app, _shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        if let Some(overlay) = handle.get_webview_window("overlay") {
                            if overlay.is_visible().unwrap_or(false) {
                                let _ = overlay.hide();
                            } else {
                                let _ = overlay.show();
                                let _ = overlay.set_focus();
                            }
                        }
                    }
                })?;

            // 插件沙箱原型（plugin-sandbox-prototype / 票 1）：默认关闭，开关开才创建
            // 独立 webview；开关关即销毁，主窗口路径不受影响。原型非生产。
            if let Err(e) = plugin_sandbox::sync_sandbox_window(app.handle()) {
                tracing::warn!(error = %e, "插件沙箱原型窗口同步失败（默认关闭，不影响主窗口）");
            }

            // 预览缩放快捷键 Cmd+= / Cmd+- / Cmd+0：
            // 用 global_shortcut 在系统层监听（WKWebView 聚焦时不触发菜单 key equivalent），
            // 主窗口聚焦时才转发，避免全局误触发。
            use tauri::Emitter;
            let emit_scale = |app: &tauri::AppHandle, delta: i32| {
                let focused = app
                    .get_window("main")
                    .map(|w| w.is_focused().unwrap_or(false))
                    .unwrap_or(false);
                if focused {
                    let _ = app.emit("preview-scale", delta);
                }
            };
            for (code, delta) in [(Code::Equal, 1), (Code::Minus, -1), (Code::Digit0, 0)] {
                let s = tauri_plugin_global_shortcut::Shortcut::new(Some(Modifiers::META), code);
                let emit_scale = emit_scale.clone();
                app.global_shortcut()
                    .on_shortcut(s, move |app, _shortcut, event| {
                        if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                            emit_scale(app, delta);
                        }
                    })?;
            }

            // ⌘Y 全局历史对话框：与 ⌘⌥T 同款机制——浏览器页签可见时带 ⌘ 的
            // keydown 落在原生子 webview，主 webview 收不到，系统层接管转发
            // （主窗口聚焦才转发，避免全局误触发）。
            let open_browser_history = tauri_plugin_global_shortcut::Shortcut::new(
                Some(Modifiers::META),
                Code::KeyY,
            );
            app.global_shortcut()
                .on_shortcut(open_browser_history, move |app, _shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        let focused = app
                            .get_window("main")
                            .map(|w| w.is_focused().unwrap_or(false))
                            .unwrap_or(false);
                        #[cfg(debug_assertions)]
                        eprintln!("[shortcut] browser-history focused={focused}");
                        if focused {
                            let _ = commands::browser_cmd::browser_show_history_window(
                                app.clone(),
                            );
                        }
                    }
                })?;

            // ⌘⌥T 新建浏览器页签：带 ⌘ 的键走 AppKit performKeyEquivalent，
            // 标准键绑定 toggleToolbarShown: 在网页收到 keydown 前把它吞掉
            // （真机实测 2026-12-11：⌃⌥T 可达网页并正常触发，⌘⌥T 到不了）。
            // 与 ⌘+=/-/0 同款方案：global_shortcut 系统层监听，主窗口聚焦时
            // 转发给前端；不聚焦不转发，避免全局误触发。
            let new_browser_tab = tauri_plugin_global_shortcut::Shortcut::new(
                Some(Modifiers::META | Modifiers::ALT),
                Code::KeyT,
            );
            app.global_shortcut()
                .on_shortcut(new_browser_tab, move |app, _shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        // BR-10 后 get_webview_window("main") 因子 webview
                        // 入驻恒为 None，窗口级操作一律 get_window。
                        let focused = app
                            .get_window("main")
                            .map(|w| w.is_focused().unwrap_or(false))
                            .unwrap_or(false);
                        // 真机取证探针（仅 dev）：每次按下都打日志。用于诊断
                        // 「浏览器页签可见时 ⌘⌥T 失灵」——若失灵场景日志缺失，
                        // 说明 handler 未触发；有日志无页签，则问题在转发下游。
                        #[cfg(debug_assertions)]
                        eprintln!("[shortcut] browser-new-tab focused={focused}");
                        if focused {
                            let _ = app.emit("browser-new-tab", ());
                        }
                    }
                })?;

            // #2079 轮 10：窗口创建即铺层栈底色（默认纸色）——页面首次绘制
            // 前的间隙不再露出系统黑底；主题色由前端 applyTheme 经 command
            // 重铺（暖/暗色加载后覆盖此默认）。
            #[cfg(target_os = "macos")]
            {
                commands::browser_cmd::set_app_bg_rgb(0xf7, 0xf7, 0xf6);
                let _ = paint_main_window_layers(app.handle(), 0xf7, 0xf7, 0xf6);
            }

            // #2078 兜底：窗口隐藏创建（conf visible:false），若前端异常导致
            // show() 永不触发，5 秒后强制显示，避免「永远无窗口」。
            #[cfg(target_os = "macos")]
            {
                let fallback_handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(5));
                    use tauri::Manager;
                    #[cfg(debug_assertions)]
                    eprintln!(
                        "[window] 5s fallback: main window exists={}",
                        fallback_handle.get_window("main").is_some()
                    );
                    if let Some(w) = fallback_handle.get_window("main") {
                        let visible = w.is_visible().unwrap_or(false);
                        #[cfg(debug_assertions)]
                        eprintln!(
                            "[window] 5s fallback: show (before visible={visible})"
                        );
                        let result = w.show();
                        #[cfg(debug_assertions)]
                        match &result {
                            Ok(()) => {
                                let visible = w.is_visible().unwrap_or(false);
                                let pos = w
                                    .outer_position()
                                    .map(|p| (p.x, p.y))
                                    .unwrap_or_default();
                                let size = w
                                    .outer_size()
                                    .map(|s| (s.width, s.height))
                                    .unwrap_or_default();
                                eprintln!(
                                    "[window] fallback after show: visible={visible} pos={pos:?} size={size:?}"
                                );
                            }
                            Err(e) => eprintln!("[window] fallback show Err: {e}"),
                        }
                        let _ = result;
                        std::thread::sleep(std::time::Duration::from_secs(2));
                        #[cfg(debug_assertions)]
                        eprintln!(
                            "[window] fallback +2s: visible={} minimized={}",
                            w.is_visible().unwrap_or(false),
                            w.is_minimized().unwrap_or(false)
                        );
                    }
                });
            }

            // 默认层版本迁移：内嵌默认升级后，过期的物化文件先快照再重建。
            let base = config::config_base(app.handle());
            surfaces::refresh_stale_defaults(&base);
            surfaces::migrate_menus_user_override(&base);
            surfaces::migrate_menus_reload_label(&base);
            surfaces::migrate_menus_pane_header(&base);
            surfaces::migrate_menus_pane_header_v2(&base);
            surfaces::migrate_menus_pane_header_v3(&base);
            config::spawn_config_watcher(app.handle().clone());
            surfaces::spawn_surfaces_watcher(app.handle().clone());
            extension_packages::spawn_extensions_watcher(app.handle().clone());
            config::seed_skill_map(app.handle());
            // 浏览器页签休眠调度（BR-12）：每分钟扫描隐藏页签。
            commands::browser_cmd::spawn_sleep_scheduler(app.handle().clone());

            // 本地派生索引 worker（data-sources-local-index 票 3.1）：单线程
            // 独占 SQLite 写连接；启动即校验 / 必要时重建索引库。
            match index::service::IndexService::start(config::config_base(app.handle())) {
                Ok(service) => {
                    app.manage(service);
                }
                Err(e) => {
                    tracing::error!(error = %e, "索引 worker 启动失败");
                }
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_file,
            open_file_direct,
            document_service::document_open_handle,
            document_service::document_read_handle,
            document_service::document_outline_handle,
            document_service::document_read_units_handle,
            sources::source_list,
            sources::source_add,
            sources::source_update,
            sources::source_archive,
            sources::source_remove,
            sources::source_list_dir,
            sources::document_open_view,
            index::service::index_status,
            index::service::index_rebuild,
            index::service::index_rescan,
            index::service::workspace_search,
            pick_folder,
            move_file,
            read_file_base64,
            register_media_path,
            load_surfaces,
            set_window_underpage_color,
            save_file,
            save_as_file,
            save_binary_as_file,
            reveal_in_finder,
            open_file_external,
            copy_file_to_clipboard,
            list_recent_documents,
            search_documents,
            import_media_file,
            import_media_bytes,
            translate_text,
            stop_translation,
            read_directory,
            get_file_info,
            flatten_files,
            list_media_in_dir,
            image_preview::read_image_preview,
            load_config,
            save_config,
            list_config_snapshots,
            restore_config_snapshot,
            create_migration_snapshot,
            restore_migration_snapshot,
            list_migration_snapshots,
            restore_surface_snapshot,
            save_surface_override,
            list_system_fonts,
            list_extensions,
            list_extension_packages,
            skill_injection_summary,
            import_extension_package,
            set_extension_package_enabled,
            remove_extension_package,
            package_extension_package,
            export_migration_package,
            import_migration_package,
            preview_migration_import,
            export_profile_package,
            preview_profile_import,
            apply_profile,
            import_profile_package,
            restore_profile_snapshot,
            list_profile_snapshots,
            list_profiles,
            set_active_profile,
            set_active_theme,
            delete_profile,
            pick_extension_source,
            pick_migration_source,
            preview_competitor_theme_cmd,
            import_competitor_theme,
            import_competitor_theme_and_activate,
            pick_competitor_theme_source,
            generate_extension_package,
            read_extension_skill,
            validate_extension_package,
            clear_data,
            get_api_key,
            set_api_key,
            delete_api_key,
            commands::capture::append_inbox,
            commands::capture::append_inbox_batch,
            commands::capture::load_today_inbox,
            commands::capture::load_inbox_by_date,
            commands::capture::edit_inbox_entry,
            commands::capture::delete_inbox_entry,
            commands::capture::archive_entry,
            commands::capture::save_config_capture,
            commands::capture::load_config_capture,
            commands::capture::set_overlay_pinned,
            commands::capture::show_overlay_window,
            commands::capture::hide_overlay_window,
            browser_open,
            browser_open_external,
            browser_find,
            browser_extract,
            browser_action_probe,
            browser_action_exec,
            commands::browser_action_cmd::browser_pending_action_list,
            commands::browser_action_cmd::browser_pending_action_confirm,
            commands::browser_action_cmd::browser_pending_action_reject,
            commands::browser_action_cmd::browser_action_download,
            browser_favicon,
            browser_navigate,
            browser_back,
            browser_forward,
            browser_reload,
            browser_set_bounds,
            browser_hide,
            browser_show,
            browser_close,
            browser_probe_sink,
            browser_probe_popups,
            browser_probe_exempt,
            browser_clear_site_data,
            browser_show_history_window,
            browser_history_list,
            browser_history_remove,
            browser_history_clear,
            run_agent_turn,
            agent_cancel,
            commands::sessions_cmd::sessions_list,
            commands::sessions_cmd::sessions_save,
            commands::sessions_cmd::sessions_delete,
            commands::evidence_cmd::evidence_list,
            commands::evidence_cmd::evidence_save,
            commands::evidence_cmd::evidence_delete,
            commands::browser_task_cmd::browser_task_list,
            commands::browser_task_cmd::browser_task_get,
            commands::browser_task_cmd::browser_task_cancel,
            commands::browser_task_cmd::browser_task_pause,
            commands::browser_task_cmd::browser_task_resume,
            commands::suggestion_cmd::suggestions_list,
            commands::suggestion_cmd::suggestion_reject,
            commands::suggestion_cmd::suggestion_accept,
            commands::suggestion_cmd::suggestion_stale,
            docx_viewer::read_docx_document,
            docx_viewer::read_docx_structure_document,
            docx_viewer::docx_stream_manifest,
            docx_viewer::docx_stream_slice,
            xlsx_viewer::read_xlsx_document,
            xlsx_viewer::read_xlsx_model,
            pptx_viewer::read_pptx_document,
            pptx_viewer::read_pptx_sections,
            pptx_viewer::resolve_pptx_media,
            pptx_viewer::resolve_pptx_image,
            pptx_viewer::resolve_pptx_embedding,
            pptx_hifi::detect_libreoffice,
            pptx_hifi::convert_pptx_hifi,
            xmind_viewer::read_xmind_document,
            excalidraw_viewer::read_excalidraw_document,
            excalidraw_viewer::read_excalidraw_source,
            excalidraw_viewer::save_excalidraw_document,
            drawio_viewer::read_drawio_document,
            drawio_viewer::read_drawio_pages,
            festival::festival_riddle_next,
            festival::festival_riddle_judge,
            commands::lamp_cmd::lamp_growth,
            commands::lamp_cmd::lamp_record_activity,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
