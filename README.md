# Omega Launcher

Launcher retrô **independente** para Minecraft Bedrock e Java. Não depende de mcpelauncher-ui-qt,
Horizon, Prism ou do pacote `bedrock-launcher`: ele tem seu próprio inventário, baixa versões
direto da Mojang e embute o runtime Bedrock no AppImage.

## Rodar (dev)

```bash
cd ~/vscode/omega-launcher
npm start
```

## Buildar o AppImage

```bash
scripts/build-appimage.sh
```

Gera `build/Omega-Launcher-x86_64.AppImage` (Electron + runtime Bedrock + app, tudo dentro).
O script precisa do `appimagetool` em `/tmp/opencode/` (ou defina `APPIMAGETOOL=/caminho`).
O runtime Bedrock é lido de `~/.local/opt/appimages/mcpelauncher` (ou `MCPELAUNCHER_DIR=/caminho`).

## Instalar atalho (sem AppImage)

```bash
npm run install:local
```

## Como funciona

### Java
- A aba **Instalar** lista as releases do manifesto oficial da Mojang.
- Antes de instalar, escolha o **loader** (obrigatório): Vanilla, **Fabric** ou **Forge**, a memória
  e se deve **baixar o Java exigido pela versão** (runtime oficial da Mojang).
- "Instalar" baixa client.jar, bibliotecas, natives e assets para `~/.local/share/omega-launcher/`.
  - Fabric: perfil oficial de `meta.fabricmc.net`.
  - Forge: roda o instalador oficial do Forge sobre a versão da Mojang.
  - Java: baixa o runtime oficial de `launchermeta.mojang.com` (ex.: Java 25 para versões novas)
    em `~/.local/share/omega-launcher/runtimes/`.
- O launch usa o Java embutido da versão quando existe; senão, o `java` do sistema.
  (`net.minecraft.client.main.Main` ou a mainClass do loader).
- Com uma conta Microsoft conectada (veja **Conta Microsoft**), o launch usa nome, UUID e token reais
  e `--userType msa`. Sem conta, mantém o modo **offline** clássico (`--userType legacy`, token `0`).
- Se a versão exigir um Java mais novo que o do sistema e o runtime não estiver instalado,
  um aviso aparece na aba **Logs**.

### Mods e Modpacks
- O botão **Mods** em cada instância Java abre uma janela de busca no **Modrinth**.
- Filtre por mod ou modpack, loader e versão do Minecraft.
- Mods são baixados em `instances/<id>/game/mods`; modpacks (.mrpack) são extraídos com overrides no diretório da instância.
- Instalar mods exige uma versão instalada com Fabric ou Forge.
- As dependências **obrigatórias** do Modrinth são resolvidas antes do mod raiz (até 8 níveis e 30
  versões, com proteção contra ciclos). Dependências opcionais, embutidas ou incompatíveis são ignoradas.
- O mapa `instances/<id>/mods-installed.json` guarda `projectId => { versionId, filename, versionNumber }`
  para não baixar o mesmo mod de novo.

### Mundos
- As **Propriedades** de cada instância listam os mundos encontrados e oferecem **Abrir pasta**.
- Java: varre `instances/<id>/game/saves/<pasta>` e usa o `level.dat` para a data de modificação.
- Bedrock: procura `minecraftWorlds` (até 4 níveis) nos dados do Omega e nas instalações externas do
  mcpelauncher; o nome vem de `levelname.txt` (fallback: nome da pasta).
- O contador **Mundos** na barra lateral usa `counts.worlds` da biblioteca.

### Bedrock
- O runtime `mcpelauncher-client` + libs vão embutidos no AppImage.
- Use **Importar APK** para trazer o APK do Minecraft Bedrock para `~/.local/share/omega-launcher/bedrock/apks`.
- O Omega extrai o APK com o `mcpelauncher-extract` oficial para `bedrock/data/versions/<nome>` e inicia o jogo apontando o game-dir para essa versão.
- Se já existir uma instalação do mcpelauncher na máquina (`~/.local/share/mcpelauncher`, o Flatpak
  `io.mrarm.mcpelauncher`, ou `MCPE_DATA_DIR`), o Omega reutiliza as versões, mundos e ajustes dela.
- **Gerar APK de teste** cria um APK genérico só para exercitar o fluxo de importação — ele não roda o jogo.
- O Bedrock 1.26.x atualmente não carrega no runtime do mcpelauncher (bug upstream: falta o símbolo
  `pthread_sigmask` no shim de libc). O Omega detecta esse e outros erros comuns (`error while loading
  shared libraries`, `Permission denied`) e mostra uma mensagem acionável na aba **Logs**. A correção
  definitiva ainda depende de atualizar o binário do mcpelauncher ou usar uma versão compatível do jogo.

### Servidores
- Hypixel (SkyBlock, BedWars, Lobby...) com IP copiável e `--server` no motor Java.

### Logs
- Aba na barra lateral com eventos do launcher, saída do jogo e erros, em tempo real.
- Tudo também é gravado em `~/.local/share/omega-launcher/logs/launcher.log`.

## Conta Microsoft

O login usa o fluxo **device code** dos endpoints `consumers` da Microsoft, sem client secret e sem
dependência externa. A cadeia é Microsoft OAuth → Xbox Live (XBL) → XSTS → Minecraft Services →
perfil. Os tokens ficam em `~/.local/share/omega-launcher/auth.json` com permissão `0600`; a sessão é
renovada pelo `refresh_token` quando faltam menos de 5 minutos, e qualquer falha de refresh limpa a
conta e volta ao modo offline.

O Omega **não embute client ID de terceiros**. Para habilitar o login, registre seu próprio app:

1. No [Portal do Azure](https://portal.azure.com/), abra **Microsoft Entra ID → Registros de aplicativo
   → Novo registro**.
2. Em tipos de conta com suporte, escolha **Contas pessoais da Microsoft** (o endpoint `consumers` não
   aceita contas corporativas sem convite).
3. Em **Autenticação**, marque **Permitir fluxos de cliente público** como **Sim**. Não é preciso
   client secret nem redirect URI para device code.
4. Copie o **Application (client) ID**.
5. Defina a variável antes de iniciar:

   ```bash
   export OMEGA_MSA_CLIENT_ID='seu-client-id'
   npm start
   ```

   Alternativa: crie `~/.local/share/omega-launcher/auth.json` com `{ "clientId": "seu-client-id" }`
   (o Omega mantém os tokens nesse mesmo arquivo depois do login).

Na barra lateral, **CONTA → Entrar** mostra o código no toast e abre a página de verificação no
navegador. Sem client ID configurado, o botão exibe um erro claro e o Java continua no modo offline.

### Dados próprios
Tudo vive em `~/.local/share/omega-launcher/`:

```
instances.json      instâncias do Omega
auth.json           conta Microsoft (0600): clientId, tokens e perfil
cache/              manifesto de versões, instaladores e packs
versions/<id>/      client.jar, version.json, installed.json, loader.json, natives/
libraries/          jars e natives baixados
assets/             index e objetos
bedrock/apks/       APKs importados
bedrock/{game,data,cache}/
forge/              instalação oficial do Forge por versão
instances/<id>/game/  saves, mods, configs e logs de cada instância
instances/<id>/mods-installed.json  cache de mods e dependências
logs/               launcher.log
```

## Estrutura

```
assets/             SVGs (ícone Ω, nuvens, grama, capas) e runtime/ no build
scripts/
  check.js          node --check em src/ e scripts/
  gen-icon.js       gera o PNG do ícone em Node puro
  install.sh        atalho .desktop + wrapper
  build-appimage.sh monta o AppDir e compacta o AppImage
src/
  main.js           Electron, IPC e janelas
  runtime.js        fachada pública do runtime
  runtime/
    events.js       EventEmitter compartilhado
    paths.js        constantes e utilitários de arquivo
    logs.js         log, histórico e pipe da saída dos jogos
    http.js         download, JSON e paralelismo
    java.js         Mojang, loaders, Java runtime e launch
    bedrock.js      runtime embutido, APKs e erros acionáveis
    mods.js         Modrinth, dependências e modpacks
    store.js        instâncias, propriedades e biblioteca
    worlds.js       mundos Java e Bedrock
    auth.js         login Microsoft/Xbox (device code)
  servers.js        lista de servidores
  preload.js        API segura
  index.html / styles.css / renderer.js
test/               testes com node:test (sem rede)
.github/workflows/ci.yml
```

## Testes

```bash
npm run check   # node --check em todos os .js de src/ e scripts/
npm test        # node:test: maven, rules, args, classifier, mundos, mods, auth e Bedrock
```

Os testes não acessam a rede: o login Microsoft usa `fetchImpl` falso e os mundos usam diretórios
temporários. O CI roda `npm ci`, `npm run check` e `npm test` em Node 20 no Ubuntu.

## Limitações atuais

- O login Microsoft exige que você registre um app Azure e defina `OMEGA_MSA_CLIENT_ID`; sem isso o
  launcher permanece offline (por segurança, nenhum client ID de terceiros é embutido).
- O Bedrock 1.26.x ainda depende de atualizar o binário do mcpelauncher (bug upstream do
  `pthread_sigmask`). O Omega detecta e explica o erro, mas não corrige o binário externo.
- Bedrock exige que você tenha o APK real (o APK genérico é só para testar o fluxo).
- Dependências opcionais/embutidas de mods não são instaladas automaticamente, por design.
- AppImage sai na faixa de ~400 MB por causa do runtime Bedrock embutido.

## Licença

[MIT](LICENSE) © 2026 Álvaro
