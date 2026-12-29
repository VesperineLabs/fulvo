# Fulvo

Cliente de API para desktop. Sem login, sem conta: tudo fica no seu computador, em `~/.fulvo/dados.json`.
O arquivo é criptografado, e a chave fica no chaveiro do sistema (GNOME Keyring, KWallet, Keychain ou Credential Manager).
Sem um chaveiro disponível, o Fulvo grava sem criptografia e avisa. Se a chave for perdida, o arquivo não abre mais.
A exportação é criptografada com uma senha escolhida na hora, pedida de novo ao importar. Também dá para exportar sem senha,
mas aí o arquivo mostra tokens e senhas.

## Token automático
Rode o login, clique no valor do token na resposta e escolha a pasta. As requisições com "Herdar da pasta" passam a mandar o token,
e o Fulvo refaz o login quando ele vence ou quando a API responde 401. O token fica só na memória, separado por ambiente.

## Importar OpenAPI ou Swagger
Em Importar, cole o link da página do Swagger ou do arquivo (`/openapi.json`, `/v3/api-docs`), ou escolha um arquivo JSON ou YAML.
Cada tag vira uma pasta, cada servidor vira um ambiente com `base_url`, e `/pedidos/{id}` vira `/pedidos/{{pedidos_id}}`.

## Guardar um valor da resposta
Clique em um valor do JSON ou de um header e dê um nome. A cada resposta 2xx, a variável é atualizada no ambiente usado no envio.
A aba Variáveis da requisição lista o que ela guarda.

## Testar uma pasta inteira
Na aba Testes de uma requisição, diga o que espera: status, campo que existe, campo igual a um valor ou tempo máximo.
Sem nenhum teste, ela passa com status 2xx. No menu da pasta, "Rodar pasta..." envia tudo na ordem da lista e mostra o que passou e o que falhou.

## Buscar e rever respostas
Ctrl+F busca na resposta; Enter e Shift+Enter andam pelos resultados. No Histórico, clique em um envio para ver a resposta daquela hora.
As respostas ficam em `~/.fulvo/historico.json`, com a mesma criptografia dos dados: até 512 KB cada e 8 MB no total. Dá para desligar em Opções.

## Insomnia
Importa o YAML atual (`insomnia.rest/5.0`) e o JSON v4. Em Exportar, o formato Insomnia gera um YAML para abrir lá, de tudo ou de uma pasta.
O token de pasta vira a função de resposta do Insomnia, e os valores guardados viram script. Testes não são exportados, e scripts não são importados.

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
- `ui/openapi.js`, `ui/insomnia.js` e `ui/checks.js`: conversão de OpenAPI e Insomnia e testes de resposta, cobertos por `npm test`
- `ui/js-yaml.min.js`: leitor de YAML ([js-yaml](https://github.com/nodeca/js-yaml), licença MIT)
- `src-tauri/src/client.rs`: envio de requisições, cookies, redirecionamentos e tempos
- `src-tauri/src/echo.rs`: alvo de teste em `localhost:4870/echo`
- `src-tauri/src/vault.rs`: criptografia do arquivo de dados (chave no chaveiro) e da exportação (senha)
- `src-tauri/src/main.rs`: janela, gravação dos dados e comandos
