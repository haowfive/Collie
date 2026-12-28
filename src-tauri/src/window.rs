use crate::AppState;
use anyhow::{anyhow, Result};
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};
use tauri::image::Image;
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    App, AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Position, Size, WebviewWindow,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub const TRAY_ID: &str = "collie-tray";
const MAIN_WINDOW_LABEL: &str = "main";
const COMPACT_WIDTH: f64 = 380.0;
const COMPACT_HEIGHT: f64 = 520.0;
const EXPANDED_WIDTH: f64 = 1180.0;
const EXPANDED_HEIGHT: f64 = 740.0;
const EDGE_MARGIN_LOGICAL: f64 = 12.0;

fn current_window_mode(state: &AppState) -> String {
    state
        .window_mode
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "compact".to_string())
}

fn is_compact_mode(state: &AppState) -> bool {
    current_window_mode(state) != "expanded"
}

#[cfg(target_os = "macos")]
fn set_macos_fullscreen_behavior(window: &WebviewWindow, allow_fullscreen: bool) {
    use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior};

    let win_clone = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Ok(ptr) = win_clone.ns_window() else {
            return;
        };
        // SAFETY: running on macOS main thread with a live NSWindow owned by Tauri.
        let ns_window: &NSWindow = unsafe { &*(ptr as *const NSWindow) };
        let mut behavior = ns_window.collectionBehavior();
        behavior.remove(NSWindowCollectionBehavior::FullScreenNone);
        if allow_fullscreen {
            behavior.remove(NSWindowCollectionBehavior::FullScreenAuxiliary);
            behavior.insert(NSWindowCollectionBehavior::FullScreenPrimary);
        } else {
            behavior.remove(NSWindowCollectionBehavior::FullScreenPrimary);
            behavior.insert(NSWindowCollectionBehavior::FullScreenAuxiliary);
        }
        ns_window.setCollectionBehavior(behavior);
    });
}

fn apply_window_chrome(window: &WebviewWindow, mode: &str, pinned: bool) {
    if mode == "expanded" {
        let _ = window.set_decorations(true);
        let _ = window.set_resizable(true);
        let _ = window.set_maximizable(true);
        let _ = window.set_always_on_top(pinned);
        #[cfg(target_os = "macos")]
        {
            let _ = window.set_title_bar_style(tauri::TitleBarStyle::Overlay);
            // Triggers tao's reapply_traffic_light_inset to restore configured traffic light position.
            let _ = window.set_title("");
            // Native green Full Screen button (⤢) when not pinned always-on-top.
            set_macos_fullscreen_behavior(window, !pinned);
        }
    } else {
        let _ = window.set_decorations(false);
        let _ = window.set_always_on_top(true);
        #[cfg(target_os = "macos")]
        {
            set_macos_fullscreen_behavior(window, false);
        }
    }
}

pub fn setup_tray_and_window(app: &App, shortcut_str: &str) -> Result<()> {
    let toggle_item = MenuItemBuilder::with_id("toggle", "打开 / 收起顶部看板").build(app)?;
    let compact_item = MenuItemBuilder::with_id("compact", "顶部小窗模式").build(app)?;
    let expanded_item = MenuItemBuilder::with_id("expanded", "展开完整看板").build(app)?;
    let sync_item = MenuItemBuilder::with_id("sync", "同步刷新").build(app)?;
    let quit_item = MenuItemBuilder::with_id("quit", "退出 Collie").build(app)?;

    let menu = MenuBuilder::new(app)
        .item(&toggle_item)
        .separator()
        .item(&compact_item)
        .item(&expanded_item)
        .separator()
        .item(&sync_item)
        .separator()
        .item(&quit_item)
        .build()?;

    let icon = Image::from_bytes(include_bytes!("../icons/tray-icon.png"))
        .map_err(|e| anyhow!("加载托盘图标失败: {e}"))?;

    let tray_builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("Collie · 左键打开顶部小看板，右键切换模式")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "toggle" => toggle_main_window(app),
            "compact" => {
                if let Some(state) = app.try_state::<AppState>() {
                    let _ = set_window_mode(app, &state, "compact");
                    show_main_window(app);
                }
            }
            "expanded" => {
                if let Some(state) = app.try_state::<AppState>() {
                    let _ = set_window_mode(app, &state, "expanded");
                    show_main_window(app);
                }
            }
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
                rect,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(state) = app.try_state::<AppState>() {
                    let center_x = extract_rect_center_x(&rect);
                    if let Ok(mut guard) = state.tray_anchor_x.lock() {
                        *guard = Some(center_x);
                    }
                    // If blur-hide fired just moments ago from clicking this very tray icon, keep it hidden.
                    let just_hid_from_blur = state
                        .last_blur_hide_at
                        .lock()
                        .ok()
                        .and_then(|g| *g)
                        .map(|t| t.elapsed() < Duration::from_millis(260))
                        .unwrap_or(false);
                    if just_hid_from_blur {
                        return;
                    }
                    let visible = app
                        .get_webview_window(MAIN_WINDOW_LABEL)
                        .and_then(|w| w.is_visible().ok())
                        .unwrap_or(false);
                    if !visible {
                        // Hidden -> open as borderless top menu-bar popover (Magpie style).
                        let _ = set_window_mode(app, &state, "compact");
                        show_main_window(app);
                        return;
                    }
                }
                toggle_main_window(app);
            }
        });

    #[cfg(target_os = "macos")]
    let tray_builder = tray_builder.icon_templated(icon);
    #[cfg(not(target_os = "macos"))]
    let tray_builder = tray_builder.icon(icon);

    tray_builder.build(app)?;

    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        // Start as borderless top compact popover with no traffic lights.
        apply_window_chrome(&window, "compact", false);
        position_for_current_mode(app.handle(), &window);
        let _ = window.show();
        let _ = window.set_focus();

        let app_handle = app.handle().clone();
        window.on_window_event(move |event| match event {
            tauri::WindowEvent::Focused(false) => {
                // Only compact popover auto-dismisses when clicking outside;
                // expanded main board stays persistently open on desktop.
                if let Some(state) = app_handle.try_state::<AppState>() {
                    if is_compact_mode(&state) {
                        if let Some(win) = app_handle.get_webview_window(MAIN_WINDOW_LABEL) {
                            if win.is_visible().unwrap_or(false) {
                                if let Ok(mut guard) = state.last_blur_hide_at.lock() {
                                    *guard = Some(Instant::now());
                                }
                                let _ = win.hide();
                            }
                        }
                    }
                }
            }
            tauri::WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                if let Some(win) = app_handle.get_webview_window(MAIN_WINDOW_LABEL) {
                    if win.is_fullscreen().unwrap_or(false) {
                        let _ = win.set_fullscreen(false);
                    }
                    let _ = win.hide();
                }
                #[cfg(target_os = "macos")]
                {
                    let _ = app_handle.set_activation_policy(tauri::ActivationPolicy::Accessory);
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

fn extract_rect_center_x(rect: &tauri::Rect) -> f64 {
    let x = match rect.position {
        Position::Physical(p) => p.x as f64,
        Position::Logical(p) => p.x,
    };
    let w = match rect.size {
        Size::Physical(s) => s.width as f64,
        Size::Logical(s) => s.width,
    };
    x + w / 2.0
}

pub fn position_for_current_mode(app: &AppHandle, window: &WebviewWindow) {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let Some(mon) = monitor else {
        return;
    };

    let scale = mon.scale_factor();
    let work = mon.work_area();
    let work_x = work.position.x;
    let work_y = work.position.y;
    let work_w = work.size.width as i32;
    let work_h = work.size.height as i32;

    let (mode, anchor_x) = app
        .try_state::<AppState>()
        .map(|s| {
            let m = current_window_mode(&s);
            let ax = s.tray_anchor_x.lock().ok().and_then(|g| *g);
            (m, ax)
        })
        .unwrap_or_else(|| ("compact".to_string(), None));

    let (logical_w, logical_h) = if mode == "expanded" {
        (EXPANDED_WIDTH, EXPANDED_HEIGHT)
    } else {
        (COMPACT_WIDTH, COMPACT_HEIGHT)
    };

    let win_w = window
        .outer_size()
        .map(|s| s.width as i32)
        .unwrap_or((logical_w * scale).round() as i32);
    let win_h = window
        .outer_size()
        .map(|s| s.height as i32)
        .unwrap_or((logical_h * scale).round() as i32);
    let margin = (EDGE_MARGIN_LOGICAL * scale).round() as i32;

    let (x, y) = if mode == "compact" {
        let cx = if let Some(ax) = anchor_x {
            let desired = (ax - (win_w as f64 / 2.0)).round() as i32;
            let min_x = work_x + margin;
            let max_x = (work_x + work_w - win_w - margin).max(min_x);
            desired.clamp(min_x, max_x)
        } else {
            (work_x + work_w - win_w - margin).max(work_x + margin)
        };
        (cx, work_y + (6.0 * scale).round() as i32)
    } else {
        let ex = work_x + ((work_w - win_w) / 2).max(0);
        let ey = work_y + ((work_h - win_h) / 2).max((24.0 * scale).round() as i32);
        (ex, ey)
    };

    let _ = window.set_position(PhysicalPosition::new(x, y));
}

pub fn show_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        return;
    };

    let compact = app
        .try_state::<AppState>()
        .map(|s| is_compact_mode(&s))
        .unwrap_or(true);
    if compact {
        position_for_current_mode(app, &window);
    }

    #[cfg(target_os = "macos")]
    {
        let policy = if compact {
            tauri::ActivationPolicy::Accessory
        } else {
            tauri::ActivationPolicy::Regular
        };
        let _ = app.set_activation_policy(policy);
        set_macos_window_alpha(&window, 1.0, 0.0);
        let _ = app.show();
    }
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    let _ = app.emit("collie://window-shown", ());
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

    show_main_window(app);
}

pub fn hide_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        if window.is_fullscreen().unwrap_or(false) {
            let _ = window.set_fullscreen(false);
        }
        let _ = window.hide();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    }
}

#[cfg(target_os = "macos")]
fn set_macos_window_alpha(window: &WebviewWindow, alpha: f64, duration_secs: f64) {
    use objc2::msg_send;
    use objc2::runtime::AnyObject;
    use objc2_app_kit::{NSAnimationContext, NSWindow};

    let win_clone = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Ok(ptr) = win_clone.ns_window() else {
            return;
        };
        // SAFETY: running on macOS main thread with a live NSWindow owned by Tauri.
        let ns_window: &NSWindow = unsafe { &*(ptr as *const NSWindow) };
        if duration_secs > 0.0 {
            NSAnimationContext::beginGrouping();
            let ctx = NSAnimationContext::currentContext();
            ctx.setDuration(duration_secs);
            ctx.setAllowsImplicitAnimation(true);
            let animator: *mut AnyObject = unsafe { msg_send![ns_window, animator] };
            if !animator.is_null() {
                let _: () = unsafe { msg_send![animator, setAlphaValue: alpha] };
            } else {
                ns_window.setAlphaValue(alpha);
            }
            NSAnimationContext::endGrouping();
        } else {
            ns_window.setAlphaValue(alpha);
        }
    });
}

#[cfg(target_os = "macos")]
fn apply_macos_window_frame(
    window: &WebviewWindow,
    mode: &str,
    anchor_x_physical: Option<f64>,
    animated: bool,
) -> bool {
    use objc2_app_kit::{NSAnimationContext, NSScreen, NSWindow};
    use objc2_foundation::{MainThreadMarker, NSPoint, NSRect, NSSize};

    let win_clone = window.clone();
    let mode_owned = mode.to_string();
    window
        .run_on_main_thread(move || {
            let Ok(ptr) = win_clone.ns_window() else {
                return;
            };
            // SAFETY: running on the macOS main thread with a live NSWindow owned by Tauri.
            let Some(mtm) = MainThreadMarker::new() else {
                return;
            };
            let ns_window: &NSWindow = unsafe { &*(ptr as *const NSWindow) };
            let screen = ns_window
                .screen()
                .or_else(|| NSScreen::mainScreen(mtm));
            let Some(screen) = screen else {
                return;
            };
            let vis = screen.visibleFrame();
            let scale = ns_window.backingScaleFactor().max(1.0);

            let (w, h, x, y) = if mode_owned == "compact" {
                let w = COMPACT_WIDTH;
                let h = COMPACT_HEIGHT;
                let min_x = vis.origin.x + EDGE_MARGIN_LOGICAL;
                let max_x = (vis.origin.x + vis.size.width - w - EDGE_MARGIN_LOGICAL).max(min_x);
                let x = if let Some(ax_phys) = anchor_x_physical {
                    let ax_pt = ax_phys / scale;
                    (ax_pt - w / 2.0).clamp(min_x, max_x)
                } else {
                    max_x
                };
                let y = vis.origin.y + vis.size.height - h - 6.0;
                (w, h, x, y)
            } else {
                let w = EXPANDED_WIDTH.min((vis.size.width - 24.0).max(640.0));
                let h = EXPANDED_HEIGHT.min((vis.size.height - 24.0).max(480.0));
                let x = vis.origin.x + ((vis.size.width - w) / 2.0).max(0.0);
                let y = vis.origin.y + ((vis.size.height - h) / 2.0).max(12.0);
                (w, h, x, y)
            };

            let target = NSRect::new(NSPoint::new(x, y), NSSize::new(w, h));
            if animated {
                NSAnimationContext::beginGrouping();
                let ctx = NSAnimationContext::currentContext();
                ctx.setDuration(0.22);
                ctx.setAllowsImplicitAnimation(true);
                ns_window.setFrame_display_animate(target, true, true);
                NSAnimationContext::endGrouping();
            } else {
                ns_window.setFrame_display_animate(target, true, false);
            }
        })
        .is_ok()
}

pub fn set_window_mode(app: &AppHandle, state: &AppState, mode: &str) -> Result<String> {
    let normalized = if mode == "expanded" {
        "expanded"
    } else {
        "compact"
    };

    let prev_mode = current_window_mode(state);
    if let Ok(mut guard) = state.window_mode.lock() {
        *guard = normalized.to_string();
    }

    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let was_visible = window.is_visible().unwrap_or(false);
        if normalized == "compact" || prev_mode != normalized {
            state.pinned.store(false, Ordering::Relaxed);
        }
        let pinned = state.pinned.load(Ordering::Relaxed);
        let anchor_x = state.tray_anchor_x.lock().ok().and_then(|g| *g);
        let should_transition = was_visible && prev_mode != normalized;

        if normalized == "compact" && window.is_fullscreen().unwrap_or(false) {
            let _ = window.set_fullscreen(false);
        }

        #[cfg(target_os = "macos")]
        {
            let policy = if normalized == "expanded" {
                tauri::ActivationPolicy::Regular
            } else {
                tauri::ActivationPolicy::Accessory
            };
            let _ = app.set_activation_policy(policy);
        }

        #[cfg(target_os = "macos")]
        if should_transition {
            // Smooth GPU alpha dissolve avoids 20x live WKWebView layout reflows during resize:
            // 1) Fade out via WindowServer GPU (70ms)
            // 2) Invisibly swap chrome + exact target frame + React mode in 1 layout pass
            // 3) Let WKWebView paint 1 frame, then GPU fade in (150ms)
            let app_clone = app.clone();
            let win_clone = window.clone();
            let target_mode = normalized.to_string();
            set_macos_window_alpha(&win_clone, 0.0, 0.07);
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(75));
                apply_window_chrome(&win_clone, &target_mode, pinned);
                let _ = apply_macos_window_frame(&win_clone, &target_mode, anchor_x, false);
                let _ = app_clone.emit("collie://window-mode-changed", target_mode.as_str());
                let _ = win_clone.set_focus();
                std::thread::sleep(Duration::from_millis(55));
                set_macos_window_alpha(&win_clone, 1.0, 0.15);
            });
            return Ok(normalized.to_string());
        }

        apply_window_chrome(&window, normalized, pinned);

        #[cfg(target_os = "macos")]
        let handled = {
            set_macos_window_alpha(&window, 1.0, 0.0);
            apply_macos_window_frame(&window, normalized, anchor_x, false)
        };
        #[cfg(not(target_os = "macos"))]
        let handled = {
            let _ = (anchor_x, should_transition);
            false
        };

        if !handled {
            let (w, h) = if normalized == "expanded" {
                (EXPANDED_WIDTH, EXPANDED_HEIGHT)
            } else {
                (COMPACT_WIDTH, COMPACT_HEIGHT)
            };
            let _ = window.set_size(Size::Logical(LogicalSize::new(w, h)));
            if normalized == "compact" || prev_mode != normalized {
                position_for_current_mode(app, &window);
            }
        }

        if was_visible {
            let _ = window.set_focus();
        }
    }

    let _ = app.emit("collie://window-mode-changed", normalized);
    Ok(normalized.to_string())
}

pub fn set_window_pinned(app: &AppHandle, state: &AppState, pinned: bool) -> bool {
    state.pinned.store(pinned, Ordering::Relaxed);
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        if is_compact_mode(state) {
            let _ = window.set_always_on_top(true);
        } else {
            let _ = window.set_always_on_top(pinned);
            #[cfg(target_os = "macos")]
            set_macos_fullscreen_behavior(&window, !pinned);
        }
    }
    pinned
}

pub fn update_tray_badge(app: &AppHandle, mention_count: usize) -> Result<()> {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let title = if mention_count > 0 {
            Some(format!("@{mention_count}"))
        } else {
            None
        };
        tray.set_title(title.as_deref())
            .map_err(|e| anyhow!("更新菜单栏角标失败: {e}"))?;
        let tooltip = if mention_count > 0 {
            format!("Collie · {mention_count} 条待回应 @我 · 左键打开顶部小看板")
        } else {
            "Collie · 左键打开顶部小看板，右键切换模式".to_string()
        };
        let _ = tray.set_tooltip(Some(tooltip.as_str()));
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
