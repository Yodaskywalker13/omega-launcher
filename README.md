# Omega Launcher

Launcher retrô e unificado de **Minecraft Java e Bedrock** para Linux. A interface é
deliberadamente simples (pixel/monospace, tema escuro), e o trabalho pesado fica com dois motores
consolidados:

- **Prism Launcher** para sessões Java (contas, Java, assets, instâncias e loaders).
- **mcpelauncher** para sessões Bedrock (runtime Android, APK, versões e mundos).

O Omega por cima cuida da experiência: biblioteca única, catálogo de mods por loader, perfil de
jogador Microsoft + Google, logs, mundos e importação de pacotes Bedrock. O motor Java próprio
(Mojang + Fabric/Forge) continua disponível para quem não tem Prism instalado.

> **Nesta release (0.2.0):** o catálogo **Forge/NeoForge via CurseForge não funciona sem uma API
> key** do CurseForge (`CURSEFORGE_API_KEY` ou `config.json`). O código está implementado, mas a API
> recusa requisições sem chave. Sem ela, use mods Forge pelo Prism ou uma instância Fabric/Quilt
> (Modrinth). Todo o resto do launcher funciona sem configuração.

## Requisitos

- Node.js 20+ e Electron (dev).
- Linux x86_64.
- **Prism Launcher** (recomendado): pacote `prismlauncher` ou Flatpak `org.prismlauncher.PrismLauncher`.
- **mcpelauncher** para Bedrock: o AppImage publicado já embute o runtime; para buildar do zero ou rodar em dev, instale o Flatpak `io.mrarm.mcpelauncher` (`flatpak install flathub io.mrarm.mcpelauncher`).
- Java 21+ para o motor Java próprio/instalador do Forge.
- `unzip`/`zip` para modpacks, APK de teste e natives.
- Opcional: API key do CurseForge para o catálogo Forge/NeoForge.
- Opcional: client IDs de Microsoft e Google para login.

## Rodar (dev)

```bash
npm install
npm start
```

## Instalar atalho

```bash
npm run install:local
```

Cria `~/.local/bin/omega-launcher` e o atalho `.desktop`.

## Buildar o AppImage

```bash
scripts/build-appimage.sh
```

Gera `build/Omega-Launcher-x86_64.AppImage` **autossuficiente** (Electron + app + runtime
Bedrock do mcpelauncher, ~700 MB): o runtime do Flatpak instalado (`io.mrarm.mcpelauncher`, o
`org.kde.Platform` e a extensão GL) é copiado para `usr/resources/runtime/{app,usr}` e executado
direto pelo loader do próprio runtime, sem `flatpak run`.

Variáveis do build:

| Variável | Efeito |
| --- | --- |
| `EMBED_BEDROCK=0` | Gera a versão leve, sem o runtime Bedrock |
| `MCPELAUNCHER_DIR` | Usa um runtime local extraído em vez do Flatpak |
| `OMEGA_MSA_CLIENT_ID` | Embute o client ID Microsoft no `AppRun` |
| `OMEGA_GOOGLE_CLIENT_ID` / `OMEGA_GOOGLE_CLIENT_SECRET` | Embute o login Google |

```bash
# AppImage completo com login Microsoft já configurado
OMEGA_MSA_CLIENT_ID='seu-client-id' scripts/build-appimage.sh
```

## Como funciona

### Sessões Java
- **Prism** (`src/runtime/prism.js`): o Omega detecta `~/.local/share/PrismLauncher` (ou
  `PRISM_ROOT` / Flatpak), lê `instance.cfg` e `mmc-pack.json`, mostra as instâncias com versão e
  loader (Fabric, Forge, NeoForge, Quilt, Vanilla) e inicia com
  `prismlauncher --launch <id>` (a conta e o Java são os do Prism).
- **Adotar**: cada instância do Prism tem o botão **Adotar**. O Omega copia o diretório do jogo para
  `~/.local/share/omega-launcher/instances/<id>/game`, registra a instância no próprio store e passa
  a iniciá-la com o **motor do Omega** (Mojang + Fabric/Forge + Java da versão), sem depender do
  Prism depois da importação. No primeiro **Jogar**, se a versão ainda não estiver instalada, ela é
  baixada automaticamente com progresso na aba Instalar.
- **Motor Omega** (`src/runtime/java.js`): instala versões direto do manifesto da Mojang, com
  Fabric/Forge opcionais, Java oficial da versão, assets e launch próprio. É também o fallback
  quando o Prism não está disponível.

### Sessões Bedrock
- O AppImage embute o runtime do mcpelauncher em `resources/runtime` (`app/` + `usr/`). O launch
  executa o binário pelo **loader do próprio runtime** (`ld-linux --library-path ...`), sem depender
  de `flatpak run`. Se não houver runtime embutido, detecta Flatpak ou instalação local
  (`MCPELAUNCHER_RUNTIME`, `~/.local/opt/appimages/mcpelauncher`).
- Versões existentes são lidas de `~/.local/share/mcpelauncher`, do diretório Flatpak
  (`~/.var/app/io.mrarm.mcpelauncher/data/mcpelauncher`) e de `MCPE_DATA_DIR`.
- Sem versão instalada, importe o **APK** do Minecraft Bedrock e o Omega extrai com
  `mcpelauncher-extract`; o launch usa `mcpelauncher-client --game-dir ... --data-dir ... --cache-dir ...`.
- A UI de login do Bedrock (mcpelauncher) é aberta pelo mesmo runtime com
  `XDG_DATA_HOME=~/.local/share`, então login e jogo usam o mesmo perfil.
- Resource packs e addons (`mcpack`/`mcaddon`/`zip`) são enviados para `resource_packs` e
  `behavior_packs` do Bedrock.
- Erros conhecidos (`pthread_sigmask`, libs ausentes, permissão) são traduzidos em dicas na aba Logs.
- O Bedrock 1.26.x atualmente para no bug upstream `pthread_sigmask` (tanto no Flatpak quanto no
  runtime embutido); versões compatíveis do jogo ou um mcpelauncher atualizado resolvem.

### Mods, loaders e catálogo
O catálogo usa a fonte oficial de cada ecossistema:

| Loader | Catálogo | Como |
| --- | --- | --- |
| Fabric / Quilt | **Modrinth** | `api.modrinth.com/v2` |
| Forge / NeoForge | **CurseForge** | `api.curseforge.com/v1` (precisa de API key) |

- Defina a API key do CurseForge em `CURSEFORGE_API_KEY` ou em
  `~/.local/share/omega-launcher/config.json` (`{ "curseforgeApiKey": "..." }`).
- Dependências obrigatórias são resolvidas antes do mod raiz (até 8 níveis / 30 versões, com
  proteção contra ciclos). Opcionais, embutidas e incompatíveis são ignoradas.
- Mods vão para `instances/<id>/game/mods` (motor Omega) ou `instances/<inst>/minecraft/mods` (Prism).
- Modpacks `.mrpack` do Modrinth são extraídos com overrides no diretório da instância.

### Contas e perfil do jogador
- **Microsoft** (`src/runtime/auth.js`): fluxo device code → Xbox Live → XSTS → Minecraft Services.
  Tokens em `auth.json` com permissão `0600`.
- **Google** (`src/runtime/google.js`): device code do Google (`openid email profile`), usado para
  vincular identidade ao perfil (nome, e-mail e avatar). Tokens em `google.json` (`0600`).
- **Perfil combinado** (`src/runtime/profile.js`): junta as duas contas ao mesmo tempo em
  `profile.json` (resumo sem tokens), exibido na aba **Contas**.
- Na própria aba **Contas** você pode colar os client IDs (salvos em `auth.json`/`config.json`) ou
  clicar em **Importar do Prism** para reaproveitar o app registration da conta Microsoft que o
  Prism já usa. Isso evita exportar variáveis de ambiente.
- Ao entrar, o código do device code aparece num painel persistente com **Copiar** e **Abrir página**
  (o código também vai automaticamente para a área de transferência). Na página da Microsoft, cole o
  código no campo de código — não deixe o autofill preencher seu e-mail.
- O autenticador do Bedrock é o mcpelauncher (conta Microsoft/Xbox), não o Google: a aba Contas tem
  o botão **Abrir login do Bedrock**.
- Para habilitar os logins manualmente, registre seus próprios apps e exporte:

  ```bash
  export OMEGA_MSA_CLIENT_ID='client-id-microsoft'
  export OMEGA_GOOGLE_CLIENT_ID='client-id-google'
  # opcional: export OMEGA_GOOGLE_CLIENT_SECRET='...'
  npm start
  ```

- **Bedrock**: o login do jogo é feito pelo mcpelauncher com a sessão Microsoft/Xbox. O Mojang não
  oferece login Google para jogar Bedrock; a conta Google fica vinculada ao perfil do launcher.

### Mundos
- Java: `saves` das instâncias Omega **e** das instâncias do Prism.
- Bedrock: procura `minecraftWorlds` nos dados do mcpelauncher (até 4 níveis).
- O contador **Mundos** na barra lateral usa `counts.worlds` da biblioteca.

### Servidores
- Lista em `src/servers.js` (Hypixel etc.) com IP copiável; no Prism o `--server` é repassado.

## Dados próprios

Tudo vive em `~/.local/share/omega-launcher/`:

```
instances.json      instâncias do Omega
config.json         configuração (ex.: curseforgeApiKey, googleClientId)
auth.json           conta Microsoft (0600)
google.json         conta Google (0600)
profile.json        perfil combinado (sem tokens)
cache/              manifesto de versões, instaladores e packs
versions/<id>/      client.jar, version.json, installed.json, loader.json, natives/
libraries/          jars e natives baixados
assets/             index e objetos
bedrock/apks/       APKs importados
bedrock/{game,data,cache}/
forge/              instalação oficial do Forge por versão
instances/<id>/game/  saves, mods, configs e logs de cada instância
logs/               launcher.log
```

O Prism e o mcpelauncher continuam donos dos próprios dados:
`~/.local/share/PrismLauncher` e `~/.local/share/mcpelauncher` (ou o diretório Flatpak).

## Variáveis de ambiente

| Variável | Efeito |
| --- | --- |
| `OMEGA_MSA_CLIENT_ID` | Client ID do app Microsoft (login Java) |
| `OMEGA_GOOGLE_CLIENT_ID` / `OMEGA_GOOGLE_CLIENT_SECRET` | Login Google do perfil |
| `CURSEFORGE_API_KEY` | Catálogo Forge/NeoForge |
| `PRISM_ROOT` / `PRISM_BIN` | Caminho do Prism Launcher |
| `MCPELAUNCHER_RUNTIME` / `MCPELAUNCHER_FLATPAK=0` | Runtime Bedrock local / desliga Flatpak |
| `MCPE_DATA_DIR` | Dados extras do mcpelauncher |
| `OMEGA_JAVA` | Java a usar no motor próprio |

## Estrutura

```
assets/                 ícone SVG/PNG do Omega
scripts/
  check.js              node --check em src/ e scripts/
  gen-icon.js           gera o PNG do ícone em Node puro
  install.sh            atalho .desktop + wrapper
  build-appimage.sh     monta o AppImage
src/
  main.js               Electron, IPC e janelas
  preload.js            API segura
  renderer.js           interface (abas Jogar, Mods, Contas, Instalar, Logs)
  index.html / styles.css
  servers.js            lista de servidores
  runtime.js            fachada pública do runtime
  runtime/
    events.js           EventEmitter compartilhado
    paths.js            constantes e utilitários de arquivo
    logs.js             log, histórico e pipe da saída dos jogos
    http.js             download, JSON (com headers) e paralelismo
    java.js             Mojang, loaders, Java runtime e launch próprio
    prism.js            integração com o Prism Launcher
    bedrock.js          mcpelauncher Flatpak/local, APKs, launch e erros
    providers.js        roteamento de catálogo por loader + normalização
    mods.js             busca, dependências, mods e modpacks
    store.js            instâncias Omega/Prism, propriedades e biblioteca
    worlds.js           mundos Java (Omega/Prism) e Bedrock
    auth.js             login Microsoft/Xbox (device code)
    google.js           login Google (device code)
    account-config.js   client IDs e importação da conta do Prism
    profile.js          perfil combinado Microsoft + Google
test/                   testes com node:test (sem rede)
.github/workflows/ci.yml
```

## Testes

```bash
npm run check   # node --check em todos os .js de src/ e scripts/
npm test        # node:test: args, auth, bedrock, classifier, google, maven,
                # mod-deps, prism, profile, providers, rules, worlds
```

Os testes não acessam a rede: logins usam `fetchImpl` falso, integrações usam `exec`/diretórios
temporários e os mundos usam diretórios temporários. O CI roda `npm ci`, `npm run check` e
`npm test` em Node 20 no Ubuntu.

## Limitações

- O login Microsoft/Google exige apps próprios registrados (client IDs). Sem isso, o launcher segue
  offline por segurança.
- Bedrock depende do runtime do mcpelauncher (embutido no AppImage ou instalado no sistema) e de
  um APK real do jogo. O Omega não exige a interface do mcpelauncher: ele inicia o runtime direto.
- O Bedrock 1.26.x ainda esbarra no bug upstream do símbolo `pthread_sigmask`; o Omega detecta e
  explica o erro, mas a correção depende do mcpelauncher/versão do jogo.
- A adoção copia o diretório da instância do Prism (pode ocupar centenas de MB); depois disso o
  Prism não é mais necessário para jogar aquela instância.
- O login do Bedrock é Microsoft/Xbox; Google não autentica sessões de jogo do Minecraft.
- A API do CurseForge exige API key própria para o catálogo Forge: **nesta release, sem chave, o
  catálogo Forge/NeoForge não funciona** (a busca retorna erro claro pedindo a chave).
- Dependências opcionais/embutidas de mods não são instaladas automaticamente, por design.

## Licença

[MIT](LICENSE) © 2026 Álvaro
