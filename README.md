# Fulvo

Cliente de API para desktop, para quem quer testar uma API sem criar conta em lugar nenhum. Sem login e sem nuvem: suas requisições, ambientes e histórico ficam só no seu computador, criptografados.

![Janela do Fulvo com uma requisição GET e a resposta em JSON](docs/fulvo.png)

- **Token automático:** faça o login uma vez e as outras requisições da pasta já vão com o token. Quando ele vence, o Fulvo refaz o login.
- **Traz o que você já tem:** importa Insomnia, OpenAPI, Swagger e comandos cURL.
- **Testes sem escrever código:** diga o que espera da resposta e rode uma pasta inteira de uma vez.
- **Variáveis e ambientes:** guarde qualquer valor de uma resposta e use em outra requisição com `{{nome}}`.
- **REST e GraphQL:** corpo em JSON, XML, texto, formulário ou multipart com arquivos.
- **Tempo de cada fase:** DNS, conexão, espera e download em cada resposta.

O Fulvo tem versão só para Linux (x86_64) por enquanto, e a interface é em português.

## Instalar

**Fedora 44 e 45**

    sudo dnf copr enable vesperinelabs/fulvo
    sudo dnf install fulvo

As versões novas chegam junto com as atualizações do sistema, no `dnf upgrade`. O pacote vem do [COPR](https://copr.fedorainfracloud.org/coprs/vesperinelabs/fulvo/), o serviço do Fedora para projetos da comunidade.

Para as outras distribuições, baixe o pacote na [página da última versão](https://github.com/VesperineLabs/fulvo/releases/latest) e rode o comando na pasta do download. Lá também há um RPM, para quem prefere não usar o COPR.

**Ubuntu 22.04 ou mais novo, Debian 12 ou mais novo**

    sudo apt install ./Fulvo_*_amd64.deb

**Outras distribuições (AppImage)**

    chmod +x Fulvo_*_amd64.AppImage
    ./Fulvo_*_amd64.AppImage

Fora do COPR, o Fulvo não se atualiza sozinho: para trocar de versão, baixe e instale o pacote novo.

## Primeiros passos

Na primeira abertura, o Fulvo já vem com exemplos que funcionam sem internet. Eles usam um servidor de teste que roda dentro do próprio programa, em `localhost:4870`.

1. Abra "Testar GET" e clique em Enviar, ou use Ctrl+Enter.
2. Para trazer uma API sua, clique em Importar e cole um link do Swagger ou um comando cURL, ou escolha um arquivo.
3. Em Ambientes, crie variáveis como `base_url` e use `{{base_url}}` nas requisições.

## Como usar

### Token automático
Rode o login, clique no valor do token na resposta e escolha a pasta. As requisições com "Herdar da pasta" passam a mandar o token, e o Fulvo refaz o login quando ele vence ou quando a API responde 401. O token fica só na memória, separado por ambiente.

### Importar OpenAPI ou Swagger
Em Importar, cole o link da página do Swagger ou do arquivo (`/openapi.json`, `/v3/api-docs`), ou escolha um arquivo JSON ou YAML. Cada tag vira uma pasta, cada servidor vira um ambiente com `base_url`, e `/pedidos/{id}` vira `/pedidos/{{pedidos_id}}`.

### Vir do Insomnia, ou voltar para ele
O Fulvo importa o YAML atual (`insomnia.rest/5.0`) e o JSON v4. Em Exportar, o formato Insomnia gera um YAML para abrir lá, de tudo ou de uma pasta. O token de pasta vira a função de resposta do Insomnia, e os valores guardados viram script. Testes não são exportados, e scripts não são importados.

### Guardar um valor da resposta
Clique em um valor do JSON ou de um header e dê um nome. A cada resposta 2xx, a variável é atualizada no ambiente usado no envio. A aba Variáveis da requisição lista o que ela guarda.

### Testar uma pasta inteira
Na aba Testes de uma requisição, diga o que espera: status, campo que existe, campo igual a um valor ou tempo máximo. Sem nenhum teste, ela passa com status 2xx. No menu da pasta, "Rodar pasta..." envia tudo na ordem da lista e mostra o que passou e o que falhou.

### Buscar e rever respostas
Ctrl+F busca na resposta; Enter e Shift+Enter andam pelos resultados. No Histórico, clique em um envio para ver a resposta daquela hora.

## Onde ficam seus dados

- Tudo fica em `~/.fulvo/`: requisições e ambientes em `dados.json`, e as respostas do histórico em `historico.json` (até 512 KB cada e 8 MB no total). Dá para desligar o histórico de respostas em Opções.
- Os arquivos são criptografados, e a chave fica no chaveiro do sistema (GNOME Keyring ou KWallet). **Se a chave for perdida, os arquivos não abrem mais.** Para ter uma cópia de segurança, use Exportar.
- Sem um chaveiro disponível, o Fulvo grava sem criptografia e avisa.
- A exportação é criptografada com uma senha escolhida na hora. Também dá para exportar sem senha, mas aí o arquivo mostra tokens e senhas.

## Desenvolvimento

O Fulvo é feito com [Tauri](https://tauri.app): a interface é HTML, CSS e JavaScript puros, e o resto é Rust. Você precisa de Rust, Node 22 ou mais novo e dos [pré-requisitos do Tauri](https://tauri.app/start/prerequisites/).

    npm install
    npm run dev                                  # abre o programa
    npm test                                     # testes da interface
    cargo test --manifest-path src-tauri/Cargo.toml   # testes da criptografia
    npm run build -- --bundles rpm               # gera um pacote: rpm, deb ou appimage

Para não mexer nos seus dados durante o desenvolvimento, aponte `FULVO_DATA` para outro arquivo: `FULVO_DATA=/tmp/fulvo/dados.json npm run dev`.

| Caminho | O que tem |
|---|---|
| `ui/app.js`, `ui/style.css` | Interface |
| `ui/openapi.js`, `ui/insomnia.js`, `ui/checks.js` | Conversão de OpenAPI e Insomnia e testes de resposta |
| `src-tauri/src/client.rs` | Envio de requisições, cookies, redirecionamentos e tempos |
| `src-tauri/src/vault.rs` | Criptografia dos dados (chave no chaveiro) e da exportação (senha) |
| `src-tauri/src/echo.rs` | Servidor de teste em `localhost:4870` |
| `src-tauri/src/main.rs` | Janela, gravação dos dados e comandos |

### Lançar uma versão
1. Atualize a versão em `package.json`, `src-tauri/Cargo.toml` e `src-tauri/tauri.conf.json`.
2. Se as bibliotecas em Rust mudaram, atualize os avisos de licença: instale o `cargo-about` com `cargo install cargo-about --locked --features cli` e rode `npm run avisos`.
3. Escreva o texto em `docs/releases/vX.Y.Z.md`.
4. Com tudo na `main`, crie e envie a tag: `git tag vX.Y.Z && git push origin vX.Y.Z`. Também dá para criar pelo site, em Releases, "Draft a new release": o texto pode ficar em branco.

O workflow [`build.yml`](.github/workflows/build.yml) gera o RPM, o DEB e o AppImage, testa a instalação em Fedora, Ubuntu e Debian, publica a release com esse texto e avisa o COPR, que compila o pacote do Fedora com a receita de `packaging/`. Para só gerar os pacotes, sem publicar, use "Run workflow" na aba Actions.

## Ajudar

Achou um problema ou tem uma ideia? [Abra uma issue](https://github.com/VesperineLabs/fulvo/issues). Em caso de erro, diga sua distribuição e a versão do Fulvo, e apague tokens e senhas antes de colar uma requisição.

## Licença

[MIT](LICENSE), da Vespérine Labs. O Fulvo inclui o [js-yaml](https://github.com/nodeca/js-yaml), também sob licença MIT: o aviso está em [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt). As bibliotecas em Rust e as licenças delas estão em [THIRD-PARTY-RUST.txt](THIRD-PARTY-RUST.txt).
