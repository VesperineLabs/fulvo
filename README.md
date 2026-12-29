# Fulvo

Cliente de API para desktop. Sem login, sem conta: tudo fica no seu computador, em `~/.fulvo/dados.json`.
O arquivo é criptografado, e a chave fica no chaveiro do sistema (GNOME Keyring, KWallet, Keychain ou Credential Manager).
Sem um chaveiro disponível, o Fulvo grava sem criptografia e avisa. Se a chave for perdida, o arquivo não abre mais.
A exportação é criptografada com uma senha escolhida na hora, pedida de novo ao importar. Também dá para exportar sem senha,
mas aí o arquivo mostra tokens e senhas.

## Token automático
Rode o login, clique no valor do token na resposta e escolha a pasta. As requisições com "Herdar da pasta" passam a mandar o token,
e o Fulvo refaz o login quando ele vence ou quando a API responde 401. O token fica só na memória, separado por ambiente.

## Rodar em desenvolvimento
Precisa de Rust, Node 20+ e dos [pré-requisitos do Tauri](https://tauri.app/start/prerequisites/).

    npm install
    npm run dev

## Gerar o instalador
    npm run build -- --bundles dmg    # Mac
    npm run build -- --bundles nsis   # Windows
    npm run build -- --bundles deb    # Ubuntu e Debian
    npm run build -- --bundles rpm    # Fedora

O workflow `.github/workflows/build.yml` gera os três no GitHub: aba Actions, "Instaladores", "Run workflow".

## Onde fica cada coisa
- `ui/`: interface (HTML, CSS e JS puros)
- `src-tauri/src/client.rs`: envio de requisições, cookies, redirecionamentos e tempos
- `src-tauri/src/echo.rs`: alvo de teste em `localhost:4870/echo`
- `src-tauri/src/vault.rs`: criptografia do arquivo de dados (chave no chaveiro) e da exportação (senha)
- `src-tauri/src/main.rs`: janela, gravação dos dados e comandos
