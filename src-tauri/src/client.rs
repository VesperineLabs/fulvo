//! Envio de requisições: conexão própria para medir cada fase, cookies em memória e redirecionamentos.
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::{header::{self, HeaderMap, HeaderName, HeaderValue}, Method, Request, Response};
use hyper_util::rt::TokioIo;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::{error::Error, io::{self, Read}, sync::Mutex, time::{Duration, Instant, SystemTime, UNIX_EPOCH}};
use tokio::{io::{AsyncRead, AsyncWrite}, net::TcpStream};
use url::{Host, Url};

const MAX_RESPONSE: usize = 50 * 1024 * 1024;

#[derive(Deserialize)]
pub struct Payload {
    method: String,
    url: String,
    headers: Vec<(String, String)>,
    body: Option<Body>,
    follow: bool,
    insecure: bool,
    /// Milissegundos; zero desliga.
    timeout: u64,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Body {
    Text { text: String, #[serde(rename = "type")] mime: String },
    Multipart { parts: Vec<Part> },
}

#[derive(Deserialize)]
struct Part {
    name: String,
    value: Option<String>,
    filename: Option<String>,
    #[serde(rename = "type")]
    mime: Option<String>,
    b64: Option<String>,
}

struct Fail { msg: String, code: Option<String> }
impl From<&str> for Fail { fn from(s: &str) -> Self { Fail { msg: s.into(), code: None } } }
impl From<String> for Fail { fn from(msg: String) -> Self { Fail { msg, code: None } } }
impl From<io::Error> for Fail {
    fn from(e: io::Error) -> Self {
        use io::ErrorKind::*;
        let (msg, code) = match e.kind() {
            ConnectionRefused => ("Conexão recusada. Confira se o servidor está rodando nessa porta.", "ECONNREFUSED"),
            ConnectionReset | ConnectionAborted | BrokenPipe | UnexpectedEof => ("O servidor fechou a conexão antes de responder.", "ECONNRESET"),
            TimedOut => ("O servidor não aceitou a conexão a tempo.", "ETIMEDOUT"),
            _ => return e.to_string().into(),
        };
        Fail { msg: msg.into(), code: Some(code.into()) }
    }
}
impl From<hyper::Error> for Fail {
    fn from(e: hyper::Error) -> Self {
        if e.is_incomplete_message() {
            return io::Error::from(io::ErrorKind::UnexpectedEof).into();
        }
        if let Some(io) = e.source().and_then(|s| s.downcast_ref::<io::Error>()) {
            return io::Error::new(io.kind(), io.to_string()).into();
        }
        if e.is_parse() {
            return format!("O servidor não respondeu em HTTP válido ({e}).").into();
        }
        e.to_string().into()
    }
}

/* ---------- cookies ---------- */
struct Cookie { name: String, value: String, domain: String, host_only: bool, path: String, secure: bool, expires: Option<i64> }

#[derive(Default)]
pub struct Jar(Mutex<Vec<Cookie>>);

fn now() -> i64 { SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64) }

impl Cookie {
    fn domain_ok(&self, host: &str) -> bool {
        host == self.domain || (!self.host_only && host.strip_suffix(&self.domain).is_some_and(|p| p.ends_with('.')))
    }
    fn path_ok(&self, path: &str) -> bool {
        path.strip_prefix(&self.path).is_some_and(|rest| rest.is_empty() || self.path.ends_with('/') || rest.starts_with('/'))
    }
    fn alive(&self) -> bool { self.expires.is_none_or(|e| e > now()) }
}

impl Jar {
    pub fn clear(&self) { self.0.lock().unwrap().clear() }

    fn store(&self, url: &Url, headers: &HeaderMap) {
        let host = url.host_str().unwrap_or("");
        let mut jar = self.0.lock().unwrap();
        for v in headers.get_all(header::SET_COOKIE) {
            let line = String::from_utf8_lossy(v.as_bytes());
            let Ok(p) = cookie::Cookie::parse(line.as_ref()) else { continue };
            let domain = p.domain().map(|d| d.trim_start_matches('.').to_lowercase()).filter(|d| !d.is_empty());
            let expires = match p.max_age() {
                Some(a) => Some(now().saturating_add(a.whole_seconds())),
                None => p.expires_datetime().map(|t| t.unix_timestamp()),
            };
            let c = Cookie {
                name: p.name().into(), value: p.value().into(),
                host_only: domain.is_none(), domain: domain.unwrap_or_else(|| host.into()),
                path: p.path().filter(|p| p.starts_with('/')).unwrap_or("/").into(),
                secure: p.secure().unwrap_or(false), expires,
            };
            if !c.domain_ok(host) { continue }
            jar.retain(|o| !(o.name == c.name && o.domain == c.domain && o.path == c.path));
            if c.alive() { jar.push(c) }
        }
    }

    fn header_for(&self, url: &Url) -> Option<HeaderValue> {
        let host = url.host_str().unwrap_or("");
        let s = self.0.lock().unwrap().iter()
            .filter(|c| c.alive() && c.domain_ok(host) && c.path_ok(url.path()) && (!c.secure || url.scheme() == "https"))
            .map(|c| format!("{}={}", c.name, c.value)).collect::<Vec<_>>().join("; ");
        if s.is_empty() { None } else { HeaderValue::from_bytes(s.as_bytes()).ok() }
    }
}

/* ---------- corpo ---------- */
fn build_body(body: Option<Body>) -> Result<Option<(Bytes, String, bool)>, Fail> {
    Ok(match body {
        None => None,
        Some(Body::Text { text, mime }) => Some((text.into(), mime, false)),
        Some(Body::Multipart { parts }) => {
            let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
            let boundary = format!("----fulvo{nanos:x}");
            let q = |s: &str| s.replace('"', "%22").replace(['\r', '\n'], " ");
            let mut out = Vec::new();
            for p in parts {
                out.extend(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{}\"", q(&p.name)).bytes());
                if let Some(data) = p.b64 {
                    let mime = p.mime.filter(|m| !m.is_empty()).unwrap_or_else(|| "application/octet-stream".into());
                    out.extend(format!("; filename=\"{}\"\r\nContent-Type: {}\r\n\r\n", q(&p.filename.unwrap_or_default()), q(&mime)).bytes());
                    out.extend(B64.decode(data).map_err(|e| e.to_string())?);
                } else {
                    out.extend(b"\r\n\r\n");
                    out.extend(p.value.unwrap_or_default().bytes());
                }
                out.extend(b"\r\n");
            }
            out.extend(format!("--{boundary}--\r\n").bytes());
            Some((out.into(), format!("multipart/form-data; boundary={boundary}"), true))
        }
    })
}

fn decode(raw: Bytes, encoding: &str) -> Bytes {
    fn all(r: impl Read) -> Option<Bytes> {
        let mut out = Vec::new();
        r.take(MAX_RESPONSE as u64).read_to_end(&mut out).ok()?;
        Some(out.into())
    }
    let r = &raw[..];
    match encoding.to_ascii_lowercase().as_str() {
        "gzip" | "x-gzip" => all(flate2::read::MultiGzDecoder::new(r)),
        "deflate" => all(flate2::read::ZlibDecoder::new(r)).or_else(|| all(flate2::read::DeflateDecoder::new(r))),
        "br" => all(brotli::Decompressor::new(r, 8192)),
        _ => None,
    }.unwrap_or(raw) // se não descomprimir, mostra os bytes originais
}

/* ---------- conexão ---------- */
type Timing = Map<String, Value>;
fn mark(t: &mut Timing, key: &str, t0: Instant) { t.insert(key.into(), json!(t0.elapsed().as_secs_f64() * 1000.0)); }

async fn connect(url: &Url, t: &mut Timing, t0: Instant) -> Result<TcpStream, Fail> {
    let port = url.port_or_known_default().unwrap_or(80);
    let addrs: Vec<std::net::SocketAddr> = match url.host().ok_or("URL sem endereço.")? {
        Host::Ipv4(ip) => vec![(ip, port).into()],
        Host::Ipv6(ip) => vec![(ip, port).into()],
        Host::Domain(d) => {
            let found = tokio::net::lookup_host((d, port)).await.map(|a| a.collect::<Vec<_>>()).unwrap_or_default();
            if found.is_empty() {
                return Err(Fail { msg: "Endereço não encontrado. Confira o domínio e sua conexão.".into(), code: Some("ENOTFOUND".into()) });
            }
            mark(t, "dns", t0);
            found
        }
    };
    // localhost costuma resolver para ::1 e 127.0.0.1; tenta um por vez.
    let mut last: Fail = "Não foi possível conectar.".into();
    for (i, a) in addrs.iter().enumerate() {
        let attempt = TcpStream::connect(a);
        let r = if i + 1 < addrs.len() {
            tokio::time::timeout(Duration::from_secs(3), attempt).await.unwrap_or_else(|_| Err(io::ErrorKind::TimedOut.into()))
        } else { attempt.await };
        match r {
            Ok(s) => { let _ = s.set_nodelay(true); mark(t, "tcp", t0); return Ok(s) }
            Err(e) => last = e.into(),
        }
    }
    Err(last)
}

struct Reply { head: Response<()>, raw: Bytes, t: Timing, ms: f64 }

async fn exchange<S>(io: S, req: Request<Full<Bytes>>, mut t: Timing, t0: Instant) -> Result<Reply, Fail>
where S: AsyncRead + AsyncWrite + Unpin + Send + 'static {
    let (mut tx, conn) = hyper::client::conn::http1::Builder::new().title_case_headers(true).handshake(TokioIo::new(io)).await?;
    // Encerra a conexão quando esta função termina ou é cancelada.
    struct Abort(tokio::task::AbortHandle);
    impl Drop for Abort { fn drop(&mut self) { self.0.abort() } }
    let _conn = Abort(tokio::spawn(conn).abort_handle());
    let (head, mut body) = tx.send_request(req).await?.into_parts();
    mark(&mut t, "ttfb", t0);
    let mut raw = Vec::new();
    while let Some(f) = body.frame().await {
        if let Ok(d) = f?.into_data() {
            if raw.len() + d.len() > MAX_RESPONSE { return Err("Resposta maior que 50 MB.".into()) }
            raw.extend_from_slice(&d);
        }
    }
    mark(&mut t, "end", t0);
    Ok(Reply { head: Response::from_parts(head, ()), raw: raw.into(), ms: t["end"].as_f64().unwrap_or(0.0), t })
}

async fn once(url: &Url, method: &Method, headers: &HeaderMap, body: &Option<Bytes>, insecure: bool) -> Result<Reply, Fail> {
    let t0 = Instant::now();
    let mut t = Timing::new();
    let tcp = connect(url, &mut t, t0).await?;
    let target = match url.query() { Some(q) => format!("{}?{q}", url.path()), None => url.path().into() };
    let mut req = Request::builder().method(method).uri(target)
        .body(Full::new(body.clone().unwrap_or_default())).map_err(|e| e.to_string())?;
    *req.headers_mut() = headers.clone();
    if url.scheme() != "https" { return exchange(tcp, req, t, t0).await }
    let tls = native_tls::TlsConnector::builder()
        .danger_accept_invalid_certs(insecure).danger_accept_invalid_hostnames(insecure)
        .build().map_err(|e| e.to_string())?;
    let host = url.host_str().unwrap_or("").trim_matches(['[', ']']);
    let s = tokio_native_tls::TlsConnector::from(tls).connect(host, tcp).await.map_err(|e| Fail {
        msg: format!("Falha no TLS: {e}. Se o certificado for autoassinado, desligue \"Validar TLS\" em Opções."),
        code: Some("TLS".into()),
    })?;
    mark(&mut t, "tls", t0);
    exchange(s, req, t, t0).await
}

fn title(name: &HeaderName) -> String {
    name.as_str().split('-').map(|w| {
        let mut c = w.chars();
        c.next().map_or(String::new(), |f| f.to_ascii_uppercase().to_string() + c.as_str())
    }).collect::<Vec<_>>().join("-")
}
fn list(h: &HeaderMap) -> Vec<(String, String)> {
    h.iter().map(|(k, v)| (title(k), String::from_utf8_lossy(v.as_bytes()).into_owned())).collect()
}

async fn run(p: Payload, jar: &Jar) -> Result<Value, Fail> {
    let mut url = Url::parse(&p.url).map_err(|_| "URL inválida.")?;
    if !matches!(url.scheme(), "http" | "https") { return Err("Só http e https são aceitos.".into()) }
    let mut method = Method::from_bytes(p.method.as_bytes()).map_err(|_| "Método inválido.")?;
    let mut headers = HeaderMap::new();
    for (k, v) in &p.headers {
        let name = HeaderName::from_bytes(k.as_bytes()).map_err(|_| format!("Nome de header inválido: {k}"))?;
        let value = HeaderValue::from_bytes(v.as_bytes()).map_err(|_| format!("Valor inválido no header {k}"))?;
        headers.append(name, value);
    }
    let mut body = None;
    if let Some((buf, mime, force)) = build_body(p.body)? {
        if force || !headers.contains_key(header::CONTENT_TYPE) {
            headers.insert(header::CONTENT_TYPE, HeaderValue::from_str(&mime).map_err(|e| e.to_string())?);
        }
        headers.remove(header::TRANSFER_ENCODING);
        body = Some(buf);
    }
    for (k, v) in [(header::USER_AGENT, concat!("Fulvo/", env!("CARGO_PKG_VERSION"))), (header::ACCEPT, "*/*"), (header::ACCEPT_ENCODING, "gzip, deflate, br")] {
        headers.entry(k).or_insert(HeaderValue::from_static(v));
    }
    headers.insert(header::CONNECTION, HeaderValue::from_static("close"));
    if !url.username().is_empty() && !headers.contains_key(header::AUTHORIZATION) {
        let un = |s: &str| percent(s);
        let v = format!("Basic {}", B64.encode([un(url.username()), vec![b':'], un(url.password().unwrap_or(""))].concat()));
        headers.insert(header::AUTHORIZATION, HeaderValue::from_str(&v).map_err(|e| e.to_string())?);
    }
    let own_cookie = headers.contains_key(header::COOKIE);
    let own_host = headers.remove(header::HOST);
    let mut custom_host = own_host;
    let mut hops = Vec::new();
    let mut total = 0.0;
    loop {
        let mut sent = headers.clone();
        let host = match url.port() { Some(p) => format!("{}:{p}", url.host_str().unwrap_or("")), None => url.host_str().unwrap_or("").into() };
        sent.insert(header::HOST, match &custom_host { Some(h) => h.clone(), None => HeaderValue::from_str(&host).map_err(|e| e.to_string())? });
        if let Some(b) = &body { sent.insert(header::CONTENT_LENGTH, b.len().into()); }
        if !own_cookie { if let Some(c) = jar.header_for(&url) { sent.insert(header::COOKIE, c); } }
        let r = once(&url, &method, &sent, &body, p.insecure).await?;
        jar.store(&url, r.head.headers());
        let status = r.head.status();
        let code = status.as_u16();
        total += r.ms;
        hops.push(json!({ "method": method.as_str(), "url": url.as_str(), "status": code, "ms": r.ms }));
        let loc = r.head.headers().get(header::LOCATION).map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned());
        if let (true, Some(loc), 301 | 302 | 303 | 307 | 308) = (p.follow, loc, code) {
            if hops.len() > 10 { return Err("Redirecionamentos demais (limite de 10).".into()) }
            let next = url.join(&loc).map_err(|_| "O servidor redirecionou para uma URL inválida.")?;
            if !matches!(next.scheme(), "http" | "https") { return Err("Redirecionamento para um protocolo não aceito.".into()) }
            if next.origin() != url.origin() {
                // Credenciais não seguem para outro servidor.
                headers.remove(header::AUTHORIZATION);
                headers.remove(header::COOKIE);
                custom_host = None;
            }
            if (code == 303 && method != Method::HEAD) || (matches!(code, 301 | 302) && method == Method::POST) {
                method = Method::GET;
                body = None;
                headers.remove(header::CONTENT_TYPE);
                headers.remove(header::CONTENT_LENGTH);
            }
            url = next;
            continue;
        }
        let enc = r.head.headers().get(header::CONTENT_ENCODING).and_then(|v| v.to_str().ok()).unwrap_or("").to_owned();
        let size = r.raw.len();
        return Ok(json!({
            "status": code, "statusText": status.canonical_reason().unwrap_or(""),
            "headers": list(r.head.headers()), "sent": list(&sent),
            "body": B64.encode(decode(r.raw, &enc)), "size": size, "t": r.t, "hops": hops, "total": total,
        }));
    }
}

fn percent(s: &str) -> Vec<u8> {
    let b = s.as_bytes();
    let (mut out, mut i) = (Vec::new(), 0);
    while i < b.len() {
        let hex = (b[i] == b'%').then(|| s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok())).flatten();
        out.push(hex.unwrap_or(b[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    out
}

pub async fn send(p: Payload, jar: &Jar) -> Value {
    let ms = p.timeout;
    let job = run(p, jar);
    let r = if ms > 0 {
        tokio::time::timeout(Duration::from_millis(ms), job).await
            .unwrap_or_else(|_| Err(format!("Sem resposta em {} s. O limite fica em Opções.", ms as f64 / 1000.0).into()))
    } else { job.await };
    r.unwrap_or_else(|f| json!({ "error": f.msg, "code": f.code }))
}
