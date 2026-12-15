use regex::Regex;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Duration;
use url::Url;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkPreview {
    pub url: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub site_name: Option<String>,
}

fn private_host_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0|\[::1\])",
        )
        .expect("regex válida")
    })
}

fn meta_tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?is)<meta\s+[^>]*>").expect("regex válida"))
}

fn title_tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?is)<title[^>]*>(.*?)</title>").expect("regex válida"))
}

fn attr_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#)
            .expect("regex válida")
    })
}

fn attributes(tag: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for captures in attr_re().captures_iter(tag) {
        let Some(name) = captures.get(1) else {
            continue;
        };
        let value = captures
            .get(2)
            .or_else(|| captures.get(3))
            .or_else(|| captures.get(4))
            .map(|value| value.as_str().to_string())
            .unwrap_or_default();
        map.entry(name.as_str().to_lowercase()).or_insert(value);
    }
    map
}

fn decode_entities(input: &str) -> String {
    static NUMERIC: OnceLock<Regex> = OnceLock::new();
    static HEX: OnceLock<Regex> = OnceLock::new();
    let numeric = NUMERIC.get_or_init(|| Regex::new(r"&#(\d+);").expect("regex válida"));
    let hex = HEX.get_or_init(|| Regex::new(r"(?i)&#x([0-9a-f]+);").expect("regex válida"));
    let replaced = input
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ");
    let replaced = numeric
        .replace_all(&replaced, |captures: &regex::Captures| {
            captures
                .get(1)
                .and_then(|value| value.as_str().parse::<u32>().ok())
                .and_then(char::from_u32)
                .map(|ch| ch.to_string())
                .unwrap_or_default()
        })
        .to_string();
    hex.replace_all(&replaced, |captures: &regex::Captures| {
        captures
            .get(1)
            .and_then(|value| u32::from_str_radix(value.as_str(), 16).ok())
            .and_then(char::from_u32)
            .map(|ch| ch.to_string())
            .unwrap_or_default()
    })
    .to_string()
}

fn parse_meta(html: &str, base_url: &str) -> LinkPreview {
    let mut meta: HashMap<String, String> = HashMap::new();
    for tag in meta_tag_re().find_iter(html) {
        let attrs = attributes(tag.as_str());
        let key = attrs
            .get("property")
            .or_else(|| attrs.get("name"))
            .map(|value| value.to_lowercase());
        if let (Some(key), Some(content)) = (key, attrs.get("content")) {
            meta.entry(key).or_insert_with(|| content.clone());
        }
    }
    let title_tag = title_tag_re()
        .captures(html)
        .and_then(|captures| captures.get(1))
        .map(|value| decode_entities(value.as_str()).trim().to_string());
    let title = meta
        .get("og:title")
        .or_else(|| meta.get("twitter:title"))
        .cloned()
        .or(title_tag)
        .unwrap_or_else(|| {
            Url::parse(base_url)
                .ok()
                .and_then(|url| url.host_str().map(|host| host.to_string()))
                .unwrap_or_else(|| base_url.to_string())
        });
    let image = meta
        .get("og:image")
        .or_else(|| meta.get("twitter:image"))
        .or_else(|| meta.get("og:image:url"))
        .and_then(|value| Url::parse(base_url).ok()?.join(value).ok())
        .map(|url| url.to_string());
    let description = meta
        .get("og:description")
        .or_else(|| meta.get("description"))
        .map(|value| decode_entities(value).chars().take(300).collect::<String>())
        .filter(|value| !value.is_empty());
    let site_name = meta
        .get("og:site_name")
        .map(|value| decode_entities(value));
    LinkPreview {
        url: base_url.to_string(),
        title: decode_entities(&title).chars().take(200).collect(),
        description,
        image,
        site_name,
    }
}

pub async fn fetch_link_preview(raw_url: &str) -> Result<LinkPreview, String> {
    let url = Url::parse(raw_url.trim()).map_err(|_| "El enlace no es válido.".to_string())?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err("Solo se admiten enlaces http o https.".to_string());
    }
    let host = url.host_str().unwrap_or("");
    if private_host_re().is_match(host) {
        return Err("No se pueden previsualizar direcciones locales.".to_string());
    }
    let host_title = host.trim_start_matches("www.").to_string();
    let fallback = LinkPreview {
        url: url.to_string(),
        title: host_title.clone(),
        description: None,
        image: None,
        site_name: Some(host_title.clone()),
    };

    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(6500))
        .redirect(reqwest::redirect::Policy::limited(10))
        .build()
        .map_err(|error| error.to_string())?;
    let response = match client
        .get(url)
        .header(
            "user-agent",
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36",
        )
        .header("accept", "text/html,application/xhtml+xml")
        .header("accept-language", "es,en;q=0.8")
        .send()
        .await
    {
        Ok(response) => response,
        Err(_) => return Ok(fallback),
    };
    if !response.status().is_success() {
        return Ok(fallback);
    }
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    if !content_type.contains("html") {
        return Ok(fallback);
    }
    let final_url = response.url().to_string();
    let mut response = response;
    let mut bytes: Vec<u8> = Vec::new();
    while bytes.len() < 400_000 {
        match response.chunk().await {
            Ok(Some(chunk)) => bytes.extend_from_slice(&chunk),
            Ok(None) => break,
            Err(_) => return Ok(fallback),
        }
    }
    let html = String::from_utf8_lossy(&bytes);
    let mut preview = parse_meta(&html, &final_url);
    preview.url = final_url;
    if preview.title.is_empty() {
        preview.title = host_title;
    }
    Ok(preview)
}
