//! What the window may open. The window shows the Darkbeacon site and the sign-in pages it sends
//! people to (EVE SSO, Discord); links to other sites (zKillboard, Dotlan) are opened in the
//! browser by the page's bridge (bridge.js) before they navigate.
//!
//! The web view asks here about every frame's navigation and does not say which frame it is, so
//! an address off the site is never opened in the browser from here: it might be a frame the
//! page (or an analytics script) made. It is cancelled instead, unless the window is in the middle
//! of signing in, where the provider's own pages and frames (captchas) load as they need.

use url::Url;

/// The sign-in providers' hosts the site sends people to (`/api/auth/eve/...`, `/api/auth/discord/...`).
const SIGN_IN_HOSTS: &[&str] = &["login.eveonline.com", "discord.com"];

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Route {
    /// The window opens it.
    Allow,
    /// The system opens it (mail, phone).
    Outside(Url),
    /// Nothing opens it.
    Cancel,
}

/// A sign-in provider's host, or one under it (`www.discord.com`).
pub fn is_sign_in(url: &Url) -> bool {
    let Some(host) = url.host_str() else { return false };
    url.scheme() == "https"
        && SIGN_IN_HOSTS
            .iter()
            .any(|known| host == *known || host.ends_with(&format!(".{known}")))
}

pub fn same_origin(a: &Url, b: &Url) -> bool {
    a.origin() == b.origin()
}

/// `url`, about to load in the window, which shows `page` now (the last main-frame load).
pub fn decide(url: &Url, page: Option<&Url>, site: &Url) -> Route {
    match url.scheme() {
        "about" | "blob" | "data" => return Route::Allow,
        "mailto" | "tel" => return Route::Outside(url.clone()),
        "http" | "https" => {}
        _ => return Route::Cancel,
    }
    if same_origin(url, site) || is_sign_in(url) {
        return Route::Allow;
    }
    // Signing in: the provider's pages may load what they need (another login option, a captcha).
    if url.scheme() == "https" && page.is_some_and(is_sign_in) {
        return Route::Allow;
    }
    Route::Cancel
}

/// What the page may ask the browser to open: web addresses and mail, nothing else.
pub fn can_open_outside(url: &Url) -> bool {
    matches!(url.scheme(), "https" | "http" | "mailto") && (url.scheme() == "mailto" || url.host_str().is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    #[test]
    fn the_site_and_sign_in_load_in_the_window() {
        let site = u("https://app.darkbeacon.space");
        let home = u("https://app.darkbeacon.space/m/chain");
        for url in [
            "https://app.darkbeacon.space/m/chain?system=31000005",
            "https://app.darkbeacon.space/api/auth/eve/signin?returnTo=%2F",
            "https://login.eveonline.com/v2/oauth/authorize?response_type=code",
            "https://discord.com/oauth2/authorize?client_id=1",
            "https://www.discord.com/login",
            "about:blank",
        ] {
            assert_eq!(decide(&u(url), Some(&home), &site), Route::Allow, "{url}");
        }
    }

    #[test]
    fn other_sites_never_load_in_the_window() {
        let site = u("https://app.darkbeacon.space");
        let home = u("https://app.darkbeacon.space/");
        for url in [
            "https://zkillboard.com/system/31000005/",
            "https://evemaps.dotlan.net/system/J123450",
            "https://td.doubleclick.net/td/ga/rul",
            "http://app.darkbeacon.space/",
            "https://login.eveonline.com.example.com/",
            "https://notdiscord.com/",
            "javascript:alert(1)",
            "file:///etc/passwd",
        ] {
            assert_eq!(decide(&u(url), Some(&home), &site), Route::Cancel, "{url}");
        }
        assert_eq!(
            decide(&u("mailto:support@darkbeacon.space"), Some(&home), &site),
            Route::Outside(u("mailto:support@darkbeacon.space"))
        );
    }

    #[test]
    fn a_provider_page_loads_what_it_needs_while_signing_in() {
        let site = u("https://app.darkbeacon.space");
        let login = u("https://login.eveonline.com/account/logon");
        assert_eq!(
            decide(&u("https://newassets.hcaptcha.com/captcha/v1/x"), Some(&login), &site),
            Route::Allow
        );
        assert_eq!(decide(&u("http://insecure.example/"), Some(&login), &site), Route::Cancel);
        // Back on the site, the rule is the site's again.
        let back = u("https://app.darkbeacon.space/");
        assert_eq!(decide(&u("https://newassets.hcaptcha.com/"), Some(&back), &site), Route::Cancel);
    }

    #[test]
    fn only_web_addresses_and_mail_open_outside() {
        assert!(can_open_outside(&u("https://zkillboard.com/kill/1/")));
        assert!(can_open_outside(&u("mailto:a@b.c")));
        assert!(!can_open_outside(&u("file:///Applications")));
        assert!(!can_open_outside(&u("javascript:alert(1)")));
        assert!(!can_open_outside(&u("x-apple.systempreferences:com.apple.preference")));
    }
}
