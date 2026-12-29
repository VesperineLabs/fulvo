//! Criptografia do arquivo de dados. A chave é sorteada uma vez e fica só no chaveiro do sistema.
//! O arquivo inteiro é cifrado, porque senha também aparece em corpo, URL, variável e histórico.

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chacha20poly1305::{aead::{Aead, KeyInit, Payload}, XChaCha20Poly1305, XNonce};

pub type Key = [u8; 32];

/// Não é JSON de propósito: uma versão antiga do Fulvo mostra erro em vez de gravar por cima.
const MAGIC: &str = "FULVO-CIFRADO-1\n";
const NONCE: usize = 24;

fn random<const N: usize>() -> Result<[u8; N], String> {
    let mut b = [0u8; N];
    getrandom::fill(&mut b).map_err(|e| e.to_string())?;
    Ok(b)
}

pub fn is_sealed(text: &str) -> bool {
    text.starts_with(MAGIC)
}

pub fn seal(key: &Key, text: &str) -> Result<String, String> {
    let nonce = random::<NONCE>()?;
    let body = XChaCha20Poly1305::new(key.into())
        .encrypt(XNonce::from_slice(&nonce), Payload { msg: text.as_bytes(), aad: MAGIC.as_bytes() })
        .map_err(|_| "Falha ao criptografar os dados")?;
    Ok(format!("{MAGIC}{}", B64.encode([&nonce[..], &body].concat())))
}

pub fn open(key: &Key, text: &str) -> Result<String, String> {
    const BAD: &str = "O arquivo está danificado ou foi criptografado com outra chave.";
    let raw = B64.decode(text.strip_prefix(MAGIC).ok_or(BAD)?.trim()).map_err(|_| BAD)?;
    if raw.len() < NONCE {
        return Err(BAD.into());
    }
    let (nonce, body) = raw.split_at(NONCE);
    let out = XChaCha20Poly1305::new(key.into())
        .decrypt(XNonce::from_slice(nonce), Payload { msg: body, aad: MAGIC.as_bytes() })
        .map_err(|_| BAD)?;
    String::from_utf8(out).map_err(|_| BAD.into())
}

fn parse(secret: Vec<u8>) -> Result<Key, String> {
    secret.try_into().map_err(|_| "A chave guardada no chaveiro não é válida.".into())
}

/// Lê a chave. `None` quer dizer que o chaveiro respondeu e não há chave nele.
fn read_key() -> Result<Option<Key>, String> {
    let entry = keyring::Entry::new("dev.fulvo.app", "dados").map_err(|e| e.to_string())?;
    match entry.get_secret() {
        Ok(s) => parse(s).map(Some),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn create_key() -> Result<Key, String> {
    let key = random::<32>()?;
    let entry = keyring::Entry::new("dev.fulvo.app", "dados").map_err(|e| e.to_string())?;
    entry.set_secret(&key).map_err(|e| e.to_string())?;
    // Só vale se o chaveiro devolver a mesma chave: sem isso, os dados ficariam ilegíveis depois.
    match read_key()? {
        Some(k) if k == key => Ok(key),
        _ => Err("O chaveiro não guardou a chave.".into()),
    }
}

/// O chaveiro bloqueia a thread (pode abrir um pedido de senha), então roda fora do runtime assíncrono.
fn blocking<T: Send + 'static>(f: fn() -> Result<T, String>) -> Result<T, String> {
    std::thread::spawn(f).join().unwrap_or_else(|_| Err("O chaveiro do sistema falhou.".into()))
}

pub fn existing_key() -> Result<Option<Key>, String> {
    blocking(read_key)
}

pub fn key_or_create() -> Result<Key, String> {
    blocking(|| match read_key()? {
        Some(k) => Ok(k),
        None => create_key(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ida_e_volta() {
        let k = [7u8; 32];
        let s = seal(&k, "{\"senha\":\"çé123\"}").unwrap();
        assert!(is_sealed(&s) && !s.contains("senha"));
        assert_eq!(open(&k, &s).unwrap(), "{\"senha\":\"çé123\"}");
        assert_ne!(s, seal(&k, "{\"senha\":\"çé123\"}").unwrap());
    }

    #[test]
    fn recusa_chave_errada_e_arquivo_alterado() {
        let s = seal(&[7u8; 32], "abc").unwrap();
        assert!(open(&[8u8; 32], &s).is_err());
        assert!(open(&[7u8; 32], &s[..s.len() - 8]).is_err());
        assert!(open(&[7u8; 32], MAGIC).is_err());
        assert!(open(&[7u8; 32], "{}").is_err());
    }
}
