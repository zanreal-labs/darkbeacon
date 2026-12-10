//! Darkbeacon for macOS, iOS and Android: one window onto the site (https://app.darkbeacon.space),
//! the site's sign-in inside it (the session is the window's cookie, as in a browser), links to
//! other sites in the browser, and notifications through APNs, which a web view cannot get by Web
//! Push.
//! Android has no push yet (no FCM): its bridge says so when the page asks for a token.
//! docs/native.md is the map; Zanek's shell (zanreal-labs/zanek, apps/shell) is the model.

mod route;

use std::sync::{Arc, Mutex};

use tauri::Manager;
use tauri::ipc::CapabilityBuilder;
use tauri::webview::PageLoadEvent;
use tauri::{App, AppHandle, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;
use url::Url;

use crate::route::Route;

const MAIN: &str = "main";

/// The site the window shows; another one (a preview) for a build: `DARKBEACON_URL=… tauri build`.
const SITE: &str = match option_env!("DARKBEACON_URL") {
    Some(url) => url,
    None => "https://app.darkbeacon.space",
};

/// Apple's push environment of the build's provisioning profile: `production` for TestFlight and
/// the stores (the default), `sandbox` for a development build (`DARKBEACON_APNS_ENVIRONMENT`).
const APNS_ENVIRONMENT: &str = match option_env!("DARKBEACON_APNS_ENVIRONMENT") {
    Some(environment) => environment,
    None => "production",
};

const PLATFORM: &str = if cfg!(target_os = "ios") {
    "ios"
} else if cfg!(target_os = "android") {
    "android"
} else {
    "macos"
};

/// What the page may call: the app's own commands, everywhere.
const SITE_PERMISSIONS: &[&str] = &["allow-open-external", "allow-set-status-bar-colour"];

/// And the notifications plugin's push commands, on the Mac and the iPhone only: Android does not
/// have the plugin (no FCM), and a permission of a plugin the app lacks fails the start.
#[cfg(any(target_os = "macos", target_os = "ios"))]
const PUSH_PERMISSIONS: &[&str] = &[
    "notifications:allow-register-for-push-notifications",
    "notifications:allow-is-permission-granted",
    "notifications:allow-register-listener",
    "notifications:allow-remove-listener",
    "notifications:allow-set-click-listener-active",
];

/// Opens another site (or mail) in the system's browser, for the page's bridge (bridge.js).
#[tauri::command]
fn open_external(app: AppHandle, url: String) -> Result<(), String> {
    let url = Url::parse(&url).map_err(|error| error.to_string())?;
    if !route::can_open_outside(&url) {
        return Err("not an address to open".into());
    }
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|error| error.to_string())
}

/// The strip behind the iPhone's status bar, in the page's background (`rgb(…)` from bridge.js):
/// the window itself starts below it (fit_web_view). Nothing elsewhere.
#[tauri::command]
fn set_status_bar_colour(app: AppHandle, colour: String) -> Result<(), String> {
    let Some((red, green, blue)) = parse_rgb(&colour) else {
        return Err("not a colour".into());
    };
    #[cfg(target_os = "ios")]
    {
        let window = app.get_webview_window(MAIN).ok_or("no window")?;
        window
            .with_webview(move |platform| unsafe { paint_behind(platform.inner(), red, green, blue) })
            .map_err(|error| error.to_string())?;
    }
    #[cfg(not(target_os = "ios"))]
    let _ = (app, red, green, blue);
    Ok(())
}

/// `rgb(r, g, b)` or `rgba(r, g, b, a)`, as getComputedStyle gives a colour.
fn parse_rgb(colour: &str) -> Option<(u8, u8, u8)> {
    let inner = colour.trim().strip_prefix("rgba(").or_else(|| colour.trim().strip_prefix("rgb("))?.strip_suffix(')')?;
    let mut parts = inner.split(|c| c == ',' || c == ' ' || c == '/').filter(|p| !p.is_empty());
    let mut next = || parts.next()?.parse::<f64>().ok().map(|v| v.clamp(0.0, 255.0).round() as u8);
    Some((next()?, next()?, next()?))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_log::Builder::new().level(log::LevelFilter::Info).build())
        .plugin(tauri_plugin_opener::init());
    #[cfg(target_os = "ios")]
    {
        builder = builder.plugin(tauri_plugin_notifications::init());
    }
    // On the Mac the plugin needs a bundled .app (the system's notification center refuses a bare
    // binary and the plugin fails the start): `tauri dev` runs without notifications.
    #[cfg(target_os = "macos")]
    if in_app_bundle() {
        builder = builder.plugin(tauri_plugin_notifications::init());
    } else {
        log::warn!("not a bundled .app: no notifications (tauri dev)");
    }
    builder
        .invoke_handler(tauri::generate_handler![open_external, set_status_bar_colour])
        .setup(setup)
        .run(tauri::generate_context!())
        .expect("Darkbeacon could not start");
}

/// Whether this run is a bundled app (`….app/Contents/MacOS/…`), not `tauri dev`'s bare binary.
#[cfg(target_os = "macos")]
fn in_app_bundle() -> bool {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.ends_with("Contents/MacOS")))
        .unwrap_or(false)
}

fn bridge_script(site: &Url, version: &str) -> String {
    include_str!("bridge.js")
        .replace("__SITE_ORIGIN__", &site.origin().ascii_serialization())
        .replace("__PLATFORM__", PLATFORM)
        .replace("__ENVIRONMENT__", APNS_ENVIRONMENT)
        .replace("__VERSION__", version)
}

fn setup(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let site = Url::parse(SITE)?;
    log::info!("Darkbeacon {} ({PLATFORM}, APNs {APNS_ENVIRONMENT}): {site}", app.package_info().version);

    // Only the site's own pages in the main window may call the app, and only for the above.
    let mut capability = CapabilityBuilder::new("site")
        .remote(format!("{}/*", site.origin().ascii_serialization()))
        .window(MAIN)
        .webview(MAIN);
    for permission in SITE_PERMISSIONS {
        capability = capability.permission(*permission);
    }
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    for permission in PUSH_PERMISSIONS {
        capability = capability.permission(*permission);
    }
    app.add_capability(capability)?;

    // The page the window shows (its last main-frame load), for the navigation rule.
    let page: Arc<Mutex<Option<Url>>> = Arc::default();
    let shown = page.clone();
    let rule_site = site.clone();
    let handle = app.handle().clone();

    let builder = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::External(site.clone()))
        .title("Darkbeacon")
        .initialization_script(bridge_script(&site, &app.package_info().version.to_string()))
        .on_navigation(move |url| {
            let current = page.lock().unwrap().clone();
            match route::decide(url, current.as_ref(), &rule_site) {
                Route::Allow => true,
                Route::Outside(url) => {
                    if let Err(error) = handle.opener().open_url(url.as_str(), None::<&str>) {
                        log::warn!("could not open {} outside: {error}", url.scheme());
                    }
                    false
                }
                Route::Cancel => {
                    log::info!("not opened in the window: {}", url.host_str().unwrap_or(url.scheme()));
                    false
                }
            }
        })
        .on_page_load(move |_window, payload| {
            if matches!(payload.event(), PageLoadEvent::Started) {
                *shown.lock().unwrap() = Some(payload.url().clone());
            }
        });

    #[cfg(desktop)]
    let builder = {
        let opener = app.handle().clone();
        let new_window_site = site.clone();
        builder
            .inner_size(1280.0, 820.0)
            .min_inner_size(720.0, 520.0)
            .center()
            // `target="_blank"` and `window.open` the bridge did not catch: the site's own pages in
            // this window, everything else in the browser.
            .on_new_window(move |url, _features| {
                if route::same_origin(&url, &new_window_site) {
                    if let Some(window) = opener.get_webview_window(MAIN) {
                        let _ = window.navigate(url);
                    }
                } else if route::can_open_outside(&url) {
                    let _ = opener.opener().open_url(url.as_str(), None::<&str>);
                }
                tauri::webview::NewWindowResponse::Deny
            })
    };

    let window = builder.build()?;
    #[cfg(target_os = "ios")]
    if let Err(error) = window.with_webview(|platform| unsafe { fit_web_view(platform.inner()) }) {
        log::warn!("could not set up the web view: {error}");
    }
    #[cfg(not(target_os = "ios"))]
    let _ = window;
    Ok(())
}

/// The iPhone's window, as Zanek's shell lays it out: the web view starts below the status bar
/// (the Dynamic Island) and runs to the screen's bottom edge (the site keeps its bottom bar clear
/// of the home indicator itself); the strip above it takes the page's background
/// (set_status_bar_colour). The scroll view's own edge blur (iOS 26 and later) is off: it smudged
/// the status bar's items.
#[cfg(target_os = "ios")]
unsafe fn fit_web_view(web_view: *mut std::ffi::c_void) {
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Sel};
    use objc2::{class, msg_send};
    let Some(web) = (unsafe { (web_view as *mut AnyObject).as_ref() }) else {
        return;
    };
    unsafe {
        let Some(parent): Option<Retained<AnyObject>> = msg_send![web, superview] else {
            return;
        };
        let scroll: Retained<AnyObject> = msg_send![web, scrollView];
        // UIScrollViewContentInsetAdjustmentNever: the page lays itself out in the area it is given.
        let _: () = msg_send![&*scroll, setContentInsetAdjustmentBehavior: 2isize];
        let _: () = msg_send![&*scroll, setBounces: false];
        for name in [c"topEdgeEffect", c"bottomEdgeEffect", c"leftEdgeEffect", c"rightEdgeEffect"] {
            let selector = Sel::register(name);
            let responds: bool = msg_send![&*scroll, respondsToSelector: selector];
            if !responds {
                continue;
            }
            let effect: Option<Retained<AnyObject>> = msg_send![&*scroll, performSelector: selector];
            if let Some(effect) = effect {
                let _: () = msg_send![&*effect, setHidden: true];
            }
        }
        // Dark until the page says otherwise (the site's dark background is the default).
        let dark: Retained<AnyObject> = msg_send![class!(UIColor), colorWithRed: 0.04f64, green: 0.04f64, blue: 0.05f64, alpha: 1.0f64];
        let _: () = msg_send![&*parent, setBackgroundColor: &*dark];

        let _: () = msg_send![web, setTranslatesAutoresizingMaskIntoConstraints: false];
        let safe: Retained<AnyObject> = msg_send![&*parent, safeAreaLayoutGuide];
        let pin = |mine: Retained<AnyObject>, theirs: Retained<AnyObject>| -> Retained<AnyObject> {
            msg_send![&*mine, constraintEqualToAnchor: &*theirs]
        };
        let constraints = [
            pin(msg_send![web, topAnchor], msg_send![&*safe, topAnchor]),
            pin(msg_send![web, leadingAnchor], msg_send![&*parent, leadingAnchor]),
            pin(msg_send![web, trailingAnchor], msg_send![&*parent, trailingAnchor]),
            pin(msg_send![web, bottomAnchor], msg_send![&*parent, bottomAnchor]),
        ];
        for constraint in constraints {
            let _: () = msg_send![&*constraint, setActive: true];
        }
    }
}

/// The status bar's strip (the web view's superview) in the page's background.
#[cfg(target_os = "ios")]
unsafe fn paint_behind(web_view: *mut std::ffi::c_void, red: u8, green: u8, blue: u8) {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    let Some(web) = (unsafe { (web_view as *mut AnyObject).as_ref() }) else {
        return;
    };
    unsafe {
        let Some(parent): Option<Retained<AnyObject>> = msg_send![web, superview] else {
            return;
        };
        let colour: Retained<AnyObject> = msg_send![
            class!(UIColor),
            colorWithRed: red as f64 / 255.0,
            green: green as f64 / 255.0,
            blue: blue as f64 / 255.0,
            alpha: 1.0f64
        ];
        let _: () = msg_send![&*parent, setBackgroundColor: &*colour];
    }
}
