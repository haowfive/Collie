use crate::AppState;
use anyhow::{anyhow, Result};
use std::sync::atomic::Ordering;
use tauri::image::Image;
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub const TRAY_ID: &str = "collie-tray";
const MAIN_WINDOW_LABEL: &str = "main";
const TOP_BAR_OFFSET_LOGICAL: f64 = 36.0;

pub fn setup_tray_and_window(app: &App, shortcut_str: &str) -> Result<()> {
    let toggle_item = MenuItemBuilder::with_id("toggle", "打开 / 隐藏 Collie").build(app)?;
    let sync_item = MenuItemBuilder::with_id("sync", "同步刷新").build(app)?;
    let quit_item = MenuItemBuilder::with_id("quit", "退出 Collie").build(app)?;

    let menu = MenuBuilder::new(app)
        .item(&toggle_item)
        .item(&sync_item)
        .separator()
        .item(&quit_item)
        .build()?;

    let icon = Image::from_bytes(include_bytes!("../icons/tray-icon.png"))
        .map_err(|e| anyhow!("加载托盘图标失败: {e}"))?;

    let tray_builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("Collie")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "toggle" => toggle_main_window(app),
            "sync" => {
                let _ = app.emit("collie://sync-requested", ());
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window(tray.app_handle());
            }
        });

    #[cfg(target_os = "macos")]
    let tray_builder = tray_builder.icon_templated(icon);
    #[cfg(not(target_os = "macos"))]
    let tray_builder = tray_builder.icon(icon);

    tray_builder.build(app)?;

    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        #[cfg(target_os = "macos")]
        {
            let _ = window_vibrancy::apply_vibrancy(
                &window,
                window_vibrancy::NSVisualEffectMaterial::HudWindow,
                Some(window_vibrancy::NSVisualEffectState::Active),
                Some(16.0),
            );
        }

        position_top_center(&window);

        let app_handle = app.handle().clone();
        window.on_window_event(move |event| match event {
            tauri::WindowEvent::Focused(false) => {
                if let Some(state) = app_handle.try_state::<AppState>() {
                    if !state.pinned.load(Ordering::Relaxed) {
                        if let Some(win) = app_handle.get_webview_window(MAIN_WINDOW_LABEL) {
                            let _ = win.hide();
                        }
                    }
                }
            }
            tauri::WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                if let Some(win) = app_handle.get_webview_window(MAIN_WINDOW_LABEL) {
                    let _ = win.hide();
                }
            }
            _ => {}
        });
    }

    if !shortcut_str.trim().is_empty() {
        let _ = register_global_shortcut(app.handle(), shortcut_str);
    }

    Ok(())
}

pub fn position_top_center(window: &WebviewWindow) {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let Some(mon) = monitor else {
        return;
    };

    let scale = mon.scale_factor();
    let mon_pos = mon.position();
    let mon_size = mon.size();
    let win_size = window
        .outer_size()
        .unwrap_or(tauri::PhysicalSize::new((1120.0 * scale) as u32, (700.0 * scale) as u32));

    let x = mon_pos.x + ((mon_size.width as i32 - win_size.width as i32) / 2).max(0);
    let y = mon_pos.y + (TOP_BAR_OFFSET_LOGICAL * scale).round() as i32;
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

pub fn toggle_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        return;
    };

    let visible = window.is_visible().unwrap_or(false);
    let focused = window.is_focused().unwrap_or(false);
    if visible && focused {
        let _ = window.hide();
        return;
    }

    let pinned = app
        .try_state::<AppState>()
        .map(|s| s.pinned.load(Ordering::Relaxed))
        .unwrap_or(false);
    if !pinned {
        position_top_center(&window);
    }

    let _ = window.show();
    let _ = window.set_focus();
    let _ = app.emit("collie://window-shown", ());
}

pub fn hide_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = window.hide();
    }
}

pub fn set_window_pinned(app: &AppHandle, state: &AppState, pinned: bool) -> bool {
    state.pinned.store(pinned, Ordering::Relaxed);
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = window.set_always_on_top(!pinned);
    }
    pinned
}

pub fn update_tray_badge(app: &AppHandle, mention_count: usize) -> Result<()> {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let title = if mention_count > 0 {
            format!("@{mention_count}")
        } else {
            String::new()
        };
        tray.set_title(Some(title))
            .map_err(|e| anyhow!("更新菜单栏角标失败: {e}"))?;
    }
    Ok(())
}

pub fn register_global_shortcut(app: &AppHandle, shortcut_str: &str) -> Result<()> {
    let trimmed = shortcut_str.trim();
    if trimmed.is_empty() {
        return Ok(());
    }

    let state = app.state::<AppState>();
    let prev = state
        .shortcut_registered
        .lock()
        .map_err(|_| anyhow!("快捷键锁异常"))?
        .clone();

    if prev.as_deref() == Some(trimmed) {
        return Ok(());
    }

    let parsed: Shortcut = trimmed
        .parse()
        .map_err(|e| anyhow!("无效的全局快捷键格式 '{trimmed}': {e}"))?;

    if let Some(old_str) = prev {
        if let Ok(old_sc) = old_str.parse::<Shortcut>() {
            let _ = app.global_shortcut().unregister(old_sc);
        }
    }

    app.global_shortcut()
        .on_shortcut(parsed, |app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                toggle_main_window(app);
            }
        })
        .map_err(|e| anyhow!("注册全局快捷键 '{trimmed}' 失败: {e}"))?;

    if let Ok(mut guard) = state.shortcut_registered.lock() {
        *guard = Some(trimmed.to_string());
    }
    Ok(())
}
