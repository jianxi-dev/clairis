mod ai_agent;
mod commands;
mod competitor_theme;
mod config;
mod docx_viewer;
mod drawio_viewer;
mod errors;
mod excalidraw_viewer;
mod extension_packages;
mod extensions;
mod festival;
mod fonts;
mod lamp;
mod media_protocol;
mod plugin_sandbox;
mod pptx_viewer;
mod surfaces;
mod types;
mod validation;
mod xlsx_viewer;
mod xmind_viewer;

use commands::ai_agent_cmd::run_agent_turn;
use commands::config_cmd::{
    create_migration_snapshot, delete_api_key, get_api_key, list_config_snapshots, list_extensions,
    list_migration_snapshots, list_system_fonts, load_config, restore_config_snapshot,
    restore_migration_snapshot, restore_surface_snapshot, save_config, set_api_key,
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
#[cfg(target_os = "macos")]
fn paint_main_window_layers(app: &tauri::AppHandle, r: u8, g: u8, b: u8) -> Result<(), String> {
    use tauri::Manager;
    let window_color = tauri::window::Color(r, g, b, 255);
    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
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
            // WKWebView 自身 layer 的底色：不透明 CALayer 的未绘制区显示
            // 它自己的层背景（默认 nil = 黑）。resize 暴露区正是「合成器
            // 还没提交新瓦片」的那块——容器层铺色盖不住 webview 自己。
            let _: () = objc::msg_send![wk, setWantsLayer: true];
            let wk_layer: id = objc::msg_send![wk, layer];
            if !wk_layer.is_null() {
                let _: () = objc::msg_send![wk_layer, setBackgroundColor: paper];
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
                    let _: () = objc::msg_send![layer, setBackgroundColor: paper];
                }
                cursor = sup;
            }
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
/// 原生层栈随主题实时重铺。
#[tauri::command]
fn set_window_underpage_color(app: tauri::AppHandle, color: String) -> Result<(), String> {
    let hex = color.trim().trim_start_matches('#');
    if hex.len() != 6 {
        return Err(format!("invalid color: {color}"));
    }
    let r = u8::from_str_radix(&hex[0..2], 16).map_err(|e| e.to_string())?;
    let g = u8::from_str_radix(&hex[2..4], 16).map_err(|e| e.to_string())?;
    let b = u8::from_str_radix(&hex[4..6], 16).map_err(|e| e.to_string())?;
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
        .on_menu_event(|app, event| {
            use tauri::Emitter;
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

            // Set overlay window background transparent (macOS)
            // CRITICAL: setOpaque(false) MUST come before setBackgroundColor(.clear)
            // Otherwise macOS ignores the clear background and shows white
            #[cfg(target_os = "macos")]
            {
                use cocoa::appkit::NSColor;
                use cocoa::base::id;
                use objc::sel;
                use objc::sel_impl;
                use raw_window_handle::HasWindowHandle;
                use std::ptr::null_mut;

                if let Ok(handle) = overlay.window_handle() {
                    if let raw_window_handle::RawWindowHandle::AppKit(h) = handle.as_raw() {
                        let ns_view: id = h.ns_view.as_ptr() as id;
                        let ns_window: id = unsafe { objc::msg_send![ns_view, window] };
                        if !ns_window.is_null() {
                            unsafe {
                                // 1. Must precede setBackgroundColor(.clear) or macOS shows white
                                let _: () = objc::msg_send![ns_window, setOpaque: false];
                                // 2. Make titlebar transparent so no gray bar shows
                                let _: () =
                                    objc::msg_send![ns_window, setTitlebarAppearsTransparent: true];
                                // 3. Set NSWindow background to clear
                                let clear: id = NSColor::clearColor(null_mut());
                                let _: () = objc::msg_send![ns_window, setBackgroundColor: clear];
                                // 4. Clear WKWebView layer background (the actual white source)
                                let content_view: id = objc::msg_send![ns_window, contentView];
                                if !content_view.is_null() {
                                    let subviews: id = objc::msg_send![content_view, subviews];
                                    let count: usize = objc::msg_send![subviews, count];
                                    for i in 0..count {
                                        let subview: id =
                                            objc::msg_send![subviews, objectAtIndex: i];
                                        let _: () = objc::msg_send![subview, setWantsLayer: true];
                                        let layer: id = objc::msg_send![subview, layer];
                                        if !layer.is_null() {
                                            let _: () =
                                                objc::msg_send![layer, setBackgroundColor: clear];
                                        }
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
                    .get_webview_window("main")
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

            // #2079 轮 10：窗口创建即铺层栈底色（默认纸色）——页面首次绘制
            // 前的间隙不再露出系统黑底；主题色由前端 applyTheme 经 command
            // 重铺（暖/暗色加载后覆盖此默认）。
            #[cfg(target_os = "macos")]
            {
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
                    if let Some(w) = fallback_handle.get_webview_window("main") {
                        let _ = w.show();
                    }
                });
            }

            // 默认层版本迁移：内嵌默认升级后，过期的物化文件先快照再重建。
            let base = config::config_base(app.handle());
            surfaces::refresh_stale_defaults(&base);
            surfaces::migrate_menus_user_override(&base);
            config::spawn_config_watcher(app.handle().clone());
            surfaces::spawn_surfaces_watcher(app.handle().clone());
            extension_packages::spawn_extensions_watcher(app.handle().clone());
            config::seed_skill_map(app.handle());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_file,
            open_file_direct,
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
            load_config,
            save_config,
            list_config_snapshots,
            restore_config_snapshot,
            create_migration_snapshot,
            restore_migration_snapshot,
            list_migration_snapshots,
            restore_surface_snapshot,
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
            run_agent_turn,
            docx_viewer::read_docx_document,
            xlsx_viewer::read_xlsx_document,
            pptx_viewer::read_pptx_document,
            xmind_viewer::read_xmind_document,
            excalidraw_viewer::read_excalidraw_document,
            drawio_viewer::read_drawio_document,
            festival::festival_riddle_next,
            festival::festival_riddle_judge,
            commands::lamp_cmd::lamp_growth,
            commands::lamp_cmd::lamp_record_activity,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
