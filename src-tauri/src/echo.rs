//! Alvo de teste em http://localhost:4870/echo, para os exemplos funcionarem sem internet.
//! Só escuta nesta máquina e só devolve o que recebeu.
use bytes::Bytes;
use http_body_util::{BodyExt, Full, Limited};
use hyper::{body::Incoming, service::service_fn, Request, Response};
use hyper_util::rt::TokioIo;
use serde_json::{json, Map, Value};
use std::{convert::Infallible, time::{SystemTime, UNIX_EPOCH}};

async fn echo(req: Request<Incoming>) -> Result<Response<Full<Bytes>>, Infallible> {
    let reply = |code: u16, v: Value| {
        Ok(Response::builder()
            .status(code)
            .header("Content-Type", "application/json; charset=utf-8")
            .body(Full::new(Bytes::from(v.to_string())))
            .unwrap())
    };
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
    match req.uri().path() {
        "/echo" => {}
        // Login de mentira para experimentar o token automático. O token só carrega o próprio vencimento.
        "/echo/login" => return reply(200, json!({ "usuario": "teste", "access_token": format!("fulvo-demo-{}", now + 60_000), "expires_in": 60 })),
        "/echo/privado" => {
            let until = req.headers().get("authorization").and_then(|v| v.to_str().ok())
                .and_then(|v| v.strip_prefix("Bearer fulvo-demo-")).and_then(|v| v.parse::<u64>().ok());
            return match until {
                Some(t) if t > now => reply(200, json!({ "ok": true, "mensagem": "Token aceito", "vence_em_segundos": (t - now) / 1000 })),
                _ => reply(401, json!({ "error": "Token ausente ou vencido" })),
            };
        }
        _ => return reply(404, json!({ "error": "Não encontrado" })),
    }
    let (head, body) = req.into_parts();
    let query: Map<String, Value> = url::form_urlencoded::parse(head.uri.query().unwrap_or("").as_bytes())
        .map(|(k, v)| (k.into_owned(), v.into_owned().into()))
        .collect();
    let headers: Map<String, Value> = head.headers.iter()
        .map(|(k, v)| (k.to_string(), String::from_utf8_lossy(v.as_bytes()).into()))
        .collect();
    let Ok(body) = Limited::new(body, 10 << 20).collect().await else {
        return reply(413, json!({ "error": "Corpo maior que 10 MB" }));
    };
    let body = String::from_utf8_lossy(&body.to_bytes()).into_owned();
    reply(200, json!({ "metodo": head.method.as_str(), "query": query, "headers": headers, "corpo": body }))
}

pub async fn serve() {
    // Porta ocupada não impede o app de abrir; só os exemplos ficam sem resposta.
    let Ok(listener) = tokio::net::TcpListener::bind(("127.0.0.1", 4870)).await else { return };
    loop {
        match listener.accept().await {
            Ok((s, _)) => {
                tokio::spawn(hyper::server::conn::http1::Builder::new().serve_connection(TokioIo::new(s), service_fn(echo)));
            }
            Err(_) => tokio::time::sleep(std::time::Duration::from_millis(100)).await,
        }
    }
}
