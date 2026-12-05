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
- Modo **offline** por enquanto (`--userType legacy`, token `0`) — login Microsoft ainda não implementado.
- Se a versão exigir um Java mais novo que o do sistema e o runtime não estiver instalado,
  um aviso aparece na aba **Logs**.

### Mods e Modpacks
- O botão **Mods** em cada instância Java abre uma janela de busca no **Modrinth**.
- Filtre por mod ou modpack, loader e versão do Minecraft.
- Mods são baixados em `instances/<id>/game/mods`; modpacks (.mrpack) são extraídos com overrides no diretório da instância.
- Instalar mods exige uma versão instalada com Fabric ou Forge.

### Bedrock
- O runtime `mcpelauncher-client` + libs vão embutidos no AppImage.
- Use **Importar APK** para trazer o APK do Minecraft Bedrock para `~/.local/share/omega-launcher/bedrock/apks`.
- O Omega extrai o APK com o `mcpelauncher-extract` oficial para `bedrock/data/versions/<nome>` e inicia o jogo apontando o game-dir para essa versão.
- Se já existir uma instalação do mcpelauncher na máquina (`~/.local/share/mcpelauncher`, o Flatpak
  `io.mrarm.mcpelauncher`, ou `MCPE_DATA_DIR`), o Omega reutiliza as versões, mundos e ajustes dela.
- **Gerar APK de teste** cria um APK genérico só para exercitar o fluxo de importação — ele não roda o jogo.
- O Bedrock 1.26.x atualmente não carrega no runtime do mcpelauncher (bug upstream: falta o símbolo
  `pthread_sigmask` no shim de libc). Atualize o mcpelauncher ou use uma versão do jogo compatível.

### Servidores
- Hypixel (SkyBlock, BedWars, Lobby...) com IP copiável e `--server` no motor Java.

### Logs
- Aba na barra lateral com eventos do launcher, saída do jogo e erros, em tempo real.
- Tudo também é gravado em `~/.local/share/omega-launcher/logs/launcher.log`.

### Dados próprios
Tudo vive em `~/.local/share/omega-launcher/`:

```
instances.json      instâncias do Omega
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

## Estrutura

```
assets/             SVGs (ícone Ω, nuvens, grama, capas) e runtime/ no build
scripts/
  gen-icon.js       gera o PNG do ícone em Node puro
  install.sh        atalho .desktop + wrapper
  build-appimage.sh monta o AppDir e compacta o AppImage
src/
  main.js           Electron, IPC e janelas
  runtime.js        downloader Mojang, loaders, launchers, Modrinth, logs e store
  servers.js        lista de servidores
  preload.js        API segura
  index.html / styles.css / renderer.js
```

## Limitações atuais

- Login Microsoft (contas reais) ainda não está implementado — o Java roda offline.
- Loaders Fabric/Forge funcionam, mas a resolução automática de dependências de mods ainda não existe.
- Bedrock exige que você tenha o APK real (o APK genérico é só para testar o fluxo).
- AppImage sai na faixa de ~400 MB por causa do runtime Bedrock embutido.

## Licença

[MIT](LICENSE) © 2026 Álvaro
