//! Criptografia do arquivo de dados e da exportação.
//! Dados: a chave é sorteada uma vez e fica só no chaveiro do sistema.
//! Exportação: a chave sai de uma senha, para o arquivo abrir em outro computador.
//! O arquivo inteiro é cifrado, porque senha também aparece em corpo, URL, variável e histórico.

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chacha20poly1305::{aead::{Aead, KeyInit, Payload}, XChaCha20Poly1305, XNonce};

pub type Key = [u8; 32];

/// Não é JSON de propósito: uma versão antiga do Fulvo mostra erro em vez de gravar por cima.
const MAGIC: &str = "FULVO-CIFRADO-1\n";
const NONCE: usize = 24;
/// O número muda junto com os parâmetros do Argon2 em `derive`.
const EXPORT_MAGIC: &str = "FULVO-EXPORT-1\n";
const SALT: usize = 16;

fn random<const N: usize>() -> Result<[u8; N], String> {
    let mut b = [0u8; N];
    getrandom::fill(&mut b).map_err(|e| e.to_string())?;
    Ok(b)
}

pub fn is_sealed(text: &str) -> bool {
    text.starts_with(MAGIC)
}

fn encrypt(key: &Key, magic: &str, text: &str) -> Result<Vec<u8>, String> {
    let nonce = random::<NONCE>()?;
    let body = XChaCha20Poly1305::new(key.into())
        .encrypt(XNonce::from_slice(&nonce), Payload { msg: text.as_bytes(), aad: magic.as_bytes() })
        .map_err(|_| "Falha ao criptografar os dados")?;
    Ok([&nonce[..], &body].concat())
}

fn decrypt(key: &Key, magic: &str, raw: &[u8]) -> Option<String> {
    if raw.len() < NONCE {
        return None;
    }
    let (nonce, body) = raw.split_at(NONCE);
    let out = XChaCha20Poly1305::new(key.into())
        .decrypt(XNonce::from_slice(nonce), Payload { msg: body, aad: magic.as_bytes() })
        .ok()?;
    String::from_utf8(out).ok()
}

pub fn seal(key: &Key, text: &str) -> Result<String, String> {
    Ok(format!("{MAGIC}{}", B64.encode(encrypt(key, MAGIC, text)?)))
}

pub fn open(key: &Key, text: &str) -> Result<String, String> {
    text.strip_prefix(MAGIC)
        .and_then(|b| B64.decode(b.trim()).ok())
        .and_then(|raw| decrypt(key, MAGIC, &raw))
        .ok_or_else(|| "O arquivo está danificado ou foi criptografado com outra chave.".into())
}

/// Argon2id com 64 MiB e 3 passadas: deixa lento testar senhas em massa.
fn derive(password: &str, salt: &[u8]) -> Result<Key, String> {
    use argon2::{Algorithm, Argon2, Params, Version};
    let params = Params::new(64 * 1024, 3, 1, Some(32)).map_err(|e| e.to_string())?;
    let mut key = [0u8; 32];
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| e.to_string())?;
    Ok(key)
}

pub fn seal_export(password: &str, text: &str) -> Result<String, String> {
    let salt = random::<SALT>()?;
    let body = encrypt(&derive(password, &salt)?, EXPORT_MAGIC, text)?;
    Ok(format!("{EXPORT_MAGIC}{}\n", B64.encode([&salt[..], &body].concat())))
}

pub fn open_export(password: &str, text: &str) -> Result<String, String> {
    const BAD: &str = "Senha errada ou arquivo danificado.";
    // Copiar e colar pode trocar a quebra de linha ou acrescentar espaços.
    let text = text.trim().strip_prefix(EXPORT_MAGIC.trim_end()).ok_or(BAD)?;
    let raw = B64.decode(text.split_whitespace().collect::<String>()).map_err(|_| BAD)?;
    if raw.len() < SALT {
        return Err(BAD.into());
    }
    let (salt, body) = raw.split_at(SALT);
    decrypt(&derive(password, salt)?, EXPORT_MAGIC, body).ok_or_else(|| BAD.into())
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

    #[test]
    fn exportacao_com_senha() {
        let s = seal_export("raposa çã", "{\"token\":\"abc\"}").unwrap();
        assert!(!s.contains("token"));
        assert_eq!(open_export("raposa çã", &s).unwrap(), "{\"token\":\"abc\"}");
        assert_eq!(open_export("raposa çã", &format!("  {}", s.replace('\n', "\r\n"))).unwrap(), "{\"token\":\"abc\"}");
        assert!(open_export("raposa", &s).is_err());
        assert!(open_export("raposa çã", &s[..s.len() - 9]).is_err());
        assert!(open_export("raposa çã", EXPORT_MAGIC).is_err());
    }
}
