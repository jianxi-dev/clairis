# 验收锚点 — plugin-baseline

锚点来源：交接 §2.1（9 形状）+ 代码 `surfaces.rs` SurfaceShape。

## R-1 数据面九形状闭集

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 规格声明形状数 = `SurfaceShape` 枚举数 | 9 | 交接§2.1 / surfaces.rs:44 |
| A-1.2 | exact | 规格形状集合与枚举集合差集 | 空集 | surfaces.rs SurfaceShape |
| A-1.3 | exact | `docs/agents/data-surface.md` 形状数 | 9 | 交接§2.1 |
