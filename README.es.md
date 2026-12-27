# Agent Depot

[English](README.md) · **Español**

Agent Depot es una CLI multiplataforma y una TUI interactiva que instala y registra
los recursos reutilizables que usan los agentes de programación. Encuentra Skills en
repositorios Git (Sources), los instala en uno o varios Hosts (Pi, Claude Code, Codex
y OpenCode) y los actualiza de forma segura. También gestiona Apps globales de usuario
mediante recipes que escribes tú, Packages nativos del Host mediante la CLI de cada
Host, Agent definitions (subagentes) y MCP servers. [Conceptos](#conceptos) define
estos términos.

Qué hace:

- **Sources y catálogo**: registra repositorios Git (además de la Source integrada
  `builtin:agent-depot`) y descubre los Skills que contienen.
- **Instalar Skills** a nivel global de usuario o por proyecto, en varios Hosts a la
  vez, fijados a una versión o siguiendo la última. Un manifiesto de proyecto permite
  que un checkout nuevo reinstale los mismos Skills.
- **Actualizaciones**: comprueba y aplica actualizaciones por lotes. Cada cambio se
  previsualiza antes y requiere confirmación explícita.
- **Instalaciones existentes**: informa de los Skills no gestionados que ya hay en
  disco, adopta los que coinciden exactamente con una Source o los elimina mediante
  una ruta explícita.
- **Apps**: gestiona aplicaciones globales de usuario mediante App recipes escritas
  por el usuario. Aprobar una recipe autoriza sus comandos, pero no instala la App;
  la instalación tiene su propia previsualización y confirmación.
- **Packages**: instala, actualiza y desinstala bundles nativos del Host (paquetes de
  Pi y plugins de Claude Code). Agent Depot delega el ciclo de vida en la CLI de cada
  Host y lee la evidencia de instalación y versión del propio Host. Un bundle reserva
  sus Skills solo mientras lo hayas seleccionado o un Host demuestre que está
  instalado, así que los Skills de un bundle no seleccionado siguen siendo instalables
  por separado.
- **Agent definitions**: copia los archivos de subagente de una Source al directorio
  global de usuario de agentes de su propio Host (Claude Code, Codex u OpenCode) y los
  vuelve a eliminar solo mientras no se hayan modificado.
- **MCP servers**: añade a Claude Code, en ámbito de usuario y mediante `claude mcp`,
  los servidores que una Source declara en su `.mcp.json` raíz, con secretos solo como
  referencias `${NAME}`.
- **Profiles**: exporta tus Sources, selecciones de Skills, App recipes y selecciones
  de Packages globales de usuario a un archivo portable, e impórtalos en otra máquina.
  La importación solo añade; nunca reemplaza.

Requiere Node.js >= 24 (Active LTS), y Git 2.29 o posterior para los Sources
de Git. La [TUI interactiva](#tui-interactiva) necesita un terminal interactivo.

## Garantía de seguridad

Agent Depot previsualiza cada cambio del sistema de archivos que gestiona y pide
confirmación explícita (`--yes` en la línea de comandos). Rechaza rutas y enlaces
inseguros en sus operaciones gestionadas del sistema de archivos.

La garantía tiene un límite: los comandos delegados. Los métodos de Skill
proporcionados por el usuario, las App recipes aprobadas, los comandos de Host
aprobados para Packages y los comandos `claude mcp` de los MCP servers se ejecutan como
procesos hijos. Agent Depot no puede
previsualizar por completo ni revertir lo que cambian fuera de sus propios cambios
gestionados.

## Instalar y actualizar Agent Depot

Agent Depot se publica como el paquete con ámbito `@iseoane/agent-depot` y ofrece el
comando `agent-depot`.

```sh
# Ejecutar sin instalar
npx @iseoane/agent-depot --version
npx @iseoane/agent-depot tui
pnpm dlx @iseoane/agent-depot tui

# O instalar globalmente
npm install --global @iseoane/agent-depot
pnpm add --global @iseoane/agent-depot
agent-depot --version
```

Los ejemplos de este documento usan el comando `agent-depot`. Sin instalación global,
`npx @iseoane/agent-depot <args>` funciona igual.

### Actualizar con npx o pnpm dlx

`npx` puede reutilizar una copia en caché de una versión anterior. Añade `@latest`
para forzar la versión más reciente:

```sh
npx @iseoane/agent-depot@latest tui
pnpm dlx @iseoane/agent-depot@latest tui
```

### Actualizar una instalación global de npm

```sh
agent-depot self update
agent-depot self update --yes
```

1. El primer comando consulta el registro público de npm y previsualiza una versión más
   reciente. No actualiza.
2. El segundo comando repite la comprobación, previsualiza el destino exacto y aplica
   la actualización.

Agent Depot solo admite este flujo si la ruta del paquete cargado coincide con el
directorio global que informa npm. Para cualquier otra instalación (pnpm, npx, local de
proyecto, mediante enlace o de procedencia desconocida) muestra instrucciones manuales.
Si la instaló mise (`mise use --global npm:@iseoane/agent-depot`), lo indica y muestra
el comando de mise que la actualiza. mise omite las versiones publicadas hace menos
tiempo que su ajuste `minimum_release_age`, así que ese comando puede quedarse en una versión
anterior; para tomar siempre la última, añade `minimum_release_age = "0s"` a la
entrada de la herramienta, por ejemplo
`"npm:@iseoane/agent-depot" = { version = "latest", minimum_release_age = "0s" }`
en `[tools]` de la configuración global de mise.
La actualización invoca npm sin shell, desactiva los scripts del paquete y no solicita
privilegios elevados ni cambia la configuración de npm. Si npm falla durante la
instalación, el paquete global puede quedar actualizado solo en parte; Agent Depot no
puede revertir los cambios de npm.

Un Agent Depot en ejecución nunca degrada los Skills integrados. Cuando un Agent Depot
más reciente instaló un Skill integrado, el más antiguo lo notifica como no
actualizable; actualiza primero Agent Depot.

## Inicio rápido

Este recorrido instala un Skill integrado para Pi y después abre la TUI. Usa la Source
integrada.

1. Lista las Sources registradas. La Source integrada es `builtin:agent-depot`:

   ```sh
   agent-depot source list
   ```

2. Descubre sus Skills. El descubrimiento solo lista candidatos; no instala nada:

   ```sh
   agent-depot discover builtin:agent-depot
   ```

3. Previsualiza la instalación. Sin `--yes`, el comando imprime la previsualización y no
   cambia nada:

   ```sh
   agent-depot install --scope user-global --source builtin:agent-depot \
     --skill agent-depot-apprecipe --host pi --version latest --portable-v1
   ```

4. Repite el comando con `--yes` para confirmar e instalar.
5. Abre la TUI para explorar, instalar, actualizar y eliminar con las mismas
   previsualizaciones:

   ```sh
   agent-depot tui
   ```

Para usar tus propios Skills, registra antes una Source de Git: consulta
[Sources](#sources).

### Nociones básicas de la línea de comandos

`agent-depot --help` (también `-h` o `help`) imprime el uso y termina con código 0.
Ejecutar `agent-depot` sin argumentos, o con un comando desconocido, es un error de uso
y termina con código 1.

Mientras un comando ejecuta un paso largo, el progreso va a stderr y stdout nunca
cambia:

- En un terminal, un indicador giratorio muestra el paso y, debajo, las últimas tres
  líneas que imprimen los procesos hijos del paso (npm, pi, git, comandos de Apps).
  Ambos se borran al terminar el paso, y un fallo sigue imprimiendo la salida
  capturada.
- Los pasos que pueden pedir datos (por ejemplo `git` pidiendo credenciales) se quedan
  en una línea estática.
- Añade `--verbose` en cualquier parte de la línea de comandos para transmitir a stderr
  la salida completa de los procesos hijos línea a línea, con líneas de paso simples y
  sin indicador giratorio.
- Sin terminal, o con `AGENT_DEPOT_NO_ANIMATION=1`, solo se imprime la línea de paso
  simple.

### Resumen de comandos

Cada comando se explica en la sección que indica su comentario.

```sh
# Skills: Sources
agent-depot source list
agent-depot source add https://github.com/example/skills.git
agent-depot source refresh git:<source-id>
agent-depot source refresh git:<source-id> --yes
agent-depot source remove git:<source-id> --yes
agent-depot source remove git:<source-id> --skill <id|path> --yes
agent-depot source prune --yes
agent-depot source migrate git:<old-source-id> git:<new-source-id> --skill <path> --yes
agent-depot source category list
agent-depot source category set <category> <source-id>...
agent-depot source category clear <source-id>...
agent-depot source category rename <category> <new-name>
agent-depot source category remove <category> --yes
agent-depot discover builtin:agent-depot git:<source-id>

# Skills: instalar
agent-depot install --scope project --source builtin:agent-depot --skill agent-depot-apprecipe --host pi --version latest --portable-v1 --yes
agent-depot install --scope user-global --source builtin:agent-depot --skill agent-depot-apprecipe --host pi --version latest --portable-v1 --yes
# Solo para un conflicto de directorio real sin seguimiento que hayas revisado explícitamente:
agent-depot install --scope project --source builtin:agent-depot --skill agent-depot-apprecipe --host pi --version latest --portable-v1 --overwrite --yes
agent-depot install --scope project --manifest --portable-v1 --yes
# Con otro nombre, cuando choca con un Skill existente:
agent-depot install --scope user-global --source git:<source-id> --skill <path> --as <nuevo-nombre> --host claude --version latest --portable-v1 --yes
# Una selección del manifiesto cuyo destino ya tiene contenido distinto:
agent-depot install --scope project --manifest --portable-v1 --overwrite --yes

# Skills: gestionar y eliminar
agent-depot skill remove <id|path>... --yes
agent-depot skill remove <id|path> --host <host>... --yes
agent-depot skill host add <id|path> --host <host>... --yes --confirm-additional-host
agent-depot uninstall --cli
agent-depot uninstall --skills --yes
agent-depot uninstall --unmanaged-skill <exact-global-path> --yes
agent-depot uninstall --data --yes

# Actualizaciones
agent-depot update check --scope project
agent-depot update apply --scope project --all --yes
agent-depot update apply --scope user-global --skill 0 --yes
agent-depot update check --scope user-global --package <selection>

# Apps
agent-depot app list
agent-depot app approve <name> --yes
agent-depot app install <name> --yes

# Packages
agent-depot package list
agent-depot package discover <source-id>
agent-depot package inspect <source-id>::<bundle-path> --host <host>
agent-depot package approve <source-id>::<bundle-path> --host <host> --action install
agent-depot package install <source-id>::<bundle-path> --host <host> --yes
agent-depot package forget <source-id>::<bundle-path> --host <host> --yes

# Agent definitions
agent-depot agent discover <source-id>
agent-depot agent install <source-id> .claude/agents/reviewer.md --yes
agent-depot agent list
agent-depot agent remove claude reviewer --yes

# MCP servers
agent-depot mcp discover <source-id>
agent-depot mcp install <source-id> <name> --host claude --yes
agent-depot mcp status <name> --host claude
agent-depot mcp remove <name> --host claude --yes

# Profiles, TUI, versión
agent-depot export --out profile.json
agent-depot import profile.json --yes
agent-depot tui
agent-depot --version
```

## Conceptos

Agent Depot usa estos términos en todo el documento.

| Término | Significado |
| --- | --- |
| Source | Un origen de Skills (y Packages): un repositorio Git registrado, o la Source integrada `builtin:agent-depot` que se distribuye con Agent Depot. |
| Category | Un nombre que das a Sources de Git para agruparlas por propósito. Una Source tiene como máximo una; la Source integrada, las Apps y los Packages no tienen. |
| Catálogo | Tu colección de Sources disponibles y de recursos gestionados seleccionados o instalados. |
| Host | Un entorno de agente de programación que usa los recursos: Pi, Claude Code, Codex u OpenCode. |
| Skill | Una capacidad reutilizable, basada sobre todo en instrucciones, que se distribuye como un directorio con un archivo `SKILL.md` (metadatos `name` y `description` obligatorios) y, opcionalmente, referencias, scripts y recursos. |
| App | Una aplicación global de usuario. Su instalación, actualización, desinstalación y el setup y teardown opcionales por Host son comandos declarados en una App recipe. Agent Depot registra la versión instalada de la App, no los archivos que crea. |
| App recipe | Un archivo JSON que escribes tú y que declara los comandos del ciclo de vida de una App y su comprobación de versión. Nunca lo proporciona una Source. |
| Package | Un bundle nativo del Host que se encuentra en una Source registrada: un paquete de Pi o un plugin de Claude Code. La CLI del propio Host lo instala y los archivos de estado del propio Host indican si está instalado. |
| Agent definition | El archivo de subagente propio de un Host (Claude Code, Codex u OpenCode) que se encuentra en una Source registrada. Agent Depot lo copia byte a byte al directorio global de usuario de agentes de ese Host. |
| MCP server | Una entrada del `.mcp.json` raíz de una Source. Agent Depot la añade a Claude Code en ámbito de usuario mediante la CLI `claude mcp` y nunca edita un archivo de configuración del Host. |
| Profile | Un archivo portable con tus elecciones globales de usuario (Sources, selecciones de Skills, App recipes, selecciones de Packages). Transporta elecciones, nunca estado instalado ni aprobaciones. |
| Recurso gestionado | Un Skill, App, Package, Agent definition o MCP server que Agent Depot registra. |
| Skill no gestionado | Un directorio de Skill en una ubicación global de usuario de Skills para el que Agent Depot no tiene registro de instalación. Agent Depot lo notifica y nunca lo actualiza. Puedes adoptarlo o eliminarlo por ruta. |
| Adopción | Poner bajo seguimiento, en su sitio, una instalación de Skill existente cuando su contenido coincide exactamente con la Source seleccionada. |

### Ámbitos de instalación

Cada instalación de un Skill tiene un ámbito. Los dos ámbitos son independientes: el
mismo Skill puede estar instalado en ambos con versiones distintas.

| Ámbito | Dónde van los Skills | Dónde se registra | Eliminación |
| --- | --- | --- | --- |
| `user-global` | `~/.agents/skills/<skill>` (la ubicación canónica, compartida por Pi, Codex y OpenCode). Claude Code recibe un enlace de directorio gestionado en `~/.claude/skills/<skill>`. | El archivo de estado `sources.json` de cada usuario. | Admitida. |
| `project` | El directorio del proyecto, en `.agents/skills/<skill>` (y un enlace de Claude). | `agent-depot.json` en la raíz del proyecto. | No admitida: las instalaciones de proyecto solo se pueden listar y actualizar. |

Las Apps y los Packages son solo globales de usuario. Una política de versión es
`latest` o `fixed:<value>`; consulta
[Instalar Skills en un proyecto](#instalar-skills-en-un-proyecto).

## Skills

### Sources

Una Source es un repositorio Git que contiene Skills (o Packages). Registra una,
refresca su copia local y después descubre qué contiene:

```sh
agent-depot source list
agent-depot source add https://github.com/example/skills.git
agent-depot source refresh git:<source-id>
agent-depot source refresh git:<source-id> --yes
```

`source list` imprime los ID de las Sources registradas.

**URL admitidas.** Agent Depot solo acepta URL de repositorios Git que usen `git:`,
`http:`, `https:` o `ssh:`. También funcionan las URL de directorios de GitHub, como
`https://github.com/cursor/plugins/tree/main/pstack`:

- Agent Depot descarga el repositorio, lee la ref de la URL y descubre Skills solo dentro
  de ese directorio. Las rutas de los Skills siguen siendo relativas al repositorio.
- La URL completa es la identidad de la Source, así que puedes refrescar una URL de
  directorio ya registrada.
- La ref ocupa un único segmento de la URL. Codifica cualquier `/` de un nombre de rama
  como `%2F`, por ejemplo `tree/release%2Fstable/pstack`.
- Una ref de versión fija explícita anula la ref de la URL y mantiene el ámbito del
  directorio.

**Refresco.** Un refresco necesita acceso a la red. Primero imprime la URL registrada
como previsualización. Sin `--yes` termina con un error antes de cualquier acceso a la
red y pide que lo repitas con `--yes`. Con
`--yes`, Agent Depot ejecuta Git con matrices de argumentos y sin shell. Mantiene una
copia ligera de la Source: el último commit de la ref seleccionada, su lista de archivos
y los manifiestos que lee el descubrimiento, sin historial ni el contenido de otros
archivos. Cada otra ref que uses tiene su propio commit en la misma copia. Leer o
instalar un Skill descarga sus archivos la primera vez, lo que necesita acceso a la red,
igual que el primer uso de una ref que nada ha refrescado. Algunos servidores no pueden
enviar un solo commit (HTTP simple, o un SHA de commit abreviado); en esos casos el
refresco descarga todas las refs con su historial. Una caché que una versión anterior
llenó con un espejo completo sigue funcionando y la sustituye el siguiente refresco
correcto. Un refresco no hace checkout de archivos, no instala Skills ni elige Sources
por ti. La Source `builtin:agent-depot`,
que pertenece al paquete, es de solo lectura y no puede refrescarse.

**Descubrimiento.** `discover` necesita uno o más ID de Source en cada invocación; usa
`source list` para encontrarlos. Lee la copia en caché sin
refrescarla, así que ejecuta antes `source refresh <id> --yes` cuando una copia falte o
esté desactualizada. Imprime una línea separada por tabuladores por cada Skill
reconocido:

```text
Candidate: <source-id>\t<skill-path>\t<name>\t<description>
```

El descubrimiento solo lista candidatos. No guarda una selección de Source, no
selecciona candidatos ni instala nada.

#### Categorías de Sources

Agrupa tus Sources de Git por propósito. Tú eliges la categoría; nada la adivina.

```sh
agent-depot source category list
agent-depot source category set research git:<source-id> git:<other-source-id>
agent-depot source category clear git:<source-id>
agent-depot source category rename research "Deep research"
agent-depot source category remove "Deep research" --yes
```

- Empiezas con diez categorías, cada una con una descripción en `list`: Development, Testing
  and quality, DevOps and infrastructure, Data and analytics, Research, Writing and
  content, UI/UX design, Productivity and automation, Business and marketing, y Security
  and compliance. Una categoría renombrada, o una tuya, no tiene descripción.
- `set` crea la categoría cuando ningún nombre coincide, sin distinguir mayúsculas. Un
  nombre tiene de 1 a 40 caracteres, sin caracteres de control ni de formato invisibles;
  `Uncategorized` está reservado. No cambia nada cuando un id no es una Source de Git
  registrada, y `clear` tampoco.
- `remove` lista las Sources que pierden su categoría y necesita `--yes`. Los demás
  comandos se aplican al momento; no tocan ningún archivo gestionado.
- Eliminar una Source borra su categoría. `source list`, los Profiles y `source migrate`
  no llevan categorías.
- Se guardan en `source-categories.json`, junto a `sources.json`. Cuando ese archivo no es
  válido, los comandos de categorías lo rechazan y lo dejan como está; repáralo o bórralo.
  [`doctor`](#recuperación-y-doctor) lo señala.

#### Eliminar una Source

La eliminación de una Source es solo global de usuario y nunca lee manifiestos de
proyecto. También borra la copia en caché de la Source, salvo que algo instalado la
use: otro Skill global de usuario que conserves, una selección de Package registrada o
una Agent definition gestionada. La previsualización indica si la copia se borra, con
su tamaño, o se conserva, y quién la usa. No es posible encontrar los manifiestos de
proyecto, así que un proyecto que use una copia borrada tiene que refrescar la Source
de nuevo. Si la copia no se puede borrar, la Source se elimina igualmente y el mensaje
dice que la copia sigue ahí.

1. La previsualización lista cada Skill global de usuario que depende de la Source. Por
   defecto, todos siguen bajo seguimiento.
2. Para borrar también Skills, pasa `--skill <id|path>` (repetible) para un subconjunto
   o `--all` para todos los Skills dependientes. También puedes seleccionar por el
   índice numérico de la lista de dependientes; una ruta de Skill formada solo por
   dígitos que exista literalmente tiene prioridad sobre el índice.
3. Borrar un Skill siempre requiere `--yes`. El contenido adoptado, y el contenido
   modificado localmente o sin una línea base de confianza, recibe una advertencia.

Antes de cambiar el estado de la Source o borrar cualquier Skill, una comprobación
previa rechaza rutas inseguras, enlaces inesperados, instalaciones ausentes, destinos
solapados y otros fallos de inspección. Una segunda comprobación previa compara el
digest del contenido de cada destino, el indicador de adopción y el estado de
modificación antes del primer borrado.

#### Borrar las copias en caché sin uso

```sh
agent-depot source prune
agent-depot source prune --yes
```

`source prune` lista las copias en caché que no usa ninguna Source registrada, Skill
global de usuario, selección de Package ni Agent definition gestionada, con su URL (o
`unknown`) y su tamaño. Solo las borra con `--yes`, y vuelve a comprobarlo justo antes
de cada borrado. No borra nada cuando no puede leer alguno de los archivos de estado, y
conserva una copia que un refresco o una descarga está usando. Los restos `.lock` y
`.tmp` son cosa de [`doctor`](#recuperación-y-doctor). Un proyecto que use una copia
borrada tiene que refrescar la Source de nuevo.

#### Reemplazar la URL de una Source

Registra primero la nueva Source Git y después migra las identidades globales de usuario
de forma explícita:

```sh
agent-depot source migrate <old-id> <new-id> --skill <path> --yes
agent-depot source migrate <old-id> <new-id> --all --yes
```

- La migración reescribe solo los registros globales de usuario seleccionados. Nunca
  mueve instalaciones físicas ni reescribe manifiestos de proyecto.
- Rechaza las colisiones de identidad.
- Una política de versión fija se conserva solo cuando la Source de reemplazo aporta
  evidencia de commit coincidente. En caso contrario se elimina la evidencia de la
  Source anterior ya resuelta.
- Las líneas base de contenido siguen vinculadas a la instalación sin cambios.
- Los métodos proporcionados por el usuario se conservan para tu revisión, no se
  reescriben.

### Instalar Skills a nivel global de usuario

Las instalaciones globales de usuario usan las ubicaciones canónicas de Host bajo tu
directorio personal: `.agents/skills/<skill>` y, cuando pides Claude, un enlace de
directorio en `.claude/skills/<skill>` (enlace simbólico relativo en POSIX, junction de
destino absoluto en Windows). Cada previsualización de instalación y cada fallo al crear el
enlace nombra el tipo que crea para tu plataforma. Son independientes de los
manifiestos de proyecto. Agent Depot las registra en el estado compartido de Sources de cada usuario,
así que las distintas invocaciones de la CLI reutilizan los mismos registros.

Antes de confirmar con `--yes`, la previsualización muestra la Source, el Skill, los
Hosts y la ubicación real adoptada o instalada.

```sh
agent-depot install --scope user-global --source builtin:agent-depot \
  --skill agent-depot-apprecipe --host pi --version latest --portable-v1 --yes
```

Se aplican las mismas opciones, reglas de conflicto y comportamiento de sobrescritura
que en una instalación de proyecto; consulta
[Instalar Skills en un proyecto](#instalar-skills-en-un-proyecto).

### Instalar Skills en un proyecto

El ámbito de proyecto actúa sobre un directorio de proyecto: el directorio actual, o el
que pases con `--project <path>` (lo aceptan `install`, `update` y `tui`). La ruta debe
ser un directorio existente sin enlaces simbólicos en su recorrido. Una ruta relativa se
resuelve respecto al directorio actual.

```sh
agent-depot install --scope project --project ../other-repo --source builtin:agent-depot --skill agent-depot-apprecipe --host pi --version latest --portable-v1
agent-depot tui --project ../other-repo
```

**Comprueba primero el destino.** Cada previsualización de ámbito de proyecto, en la CLI
y en la TUI, empieza con `Project: <absolute path>`, así que ves dónde se escribirán los
Skills antes de confirmar. Una instalación por lotes en la TUI muestra esa línea y las
advertencias una sola vez para todo el lote. Pueden seguirle dos advertencias no
bloqueantes cuando el directorio parezca no intencionado:

- Está dentro de un repositorio Git pero no es su nivel superior (la advertencia nombra
  el nivel superior).
- No tiene `agent-depot.json` ni ninguno de `.agents`, `.claude`, `.codex`, `.opencode`
  o `.pi`.

Un proyecto totalmente nuevo se instala igualmente tras la advertencia. La eliminación
de proyecto no existe, así que esto se aplica solo a instalar y actualizar.

#### Opciones obligatorias

Una instalación de proyecto necesita todo esto:

| Opción | Valor |
| --- | --- |
| `--scope project` | Explícito; Agent Depot nunca presupone un ámbito en la automatización. |
| `--source` | El ID de la Source. |
| `--skill` | La ruta del Skill en la Source. |
| `--host` | Uno o más de `pi`, `claude`, `codex`, `opencode`. |
| `--version` | `latest` o `fixed:<value>` (la política de versión). |
| `--portable-v1` | Exige el formato portable validado. La compatibilidad se deriva de los bytes de la fuente y de las exclusiones, no de tu afirmación. |

Reglas de la política de versión:

- Las Sources externas necesitan un commit de Git fijo de 40 o 64 caracteres.
- Para la Source integrada, `latest` sigue el paquete de Agent Depot instalado. Una
  política fija solo se acepta cuando su valor es igual a la versión actual de ese
  paquete; otros valores fallan en cerrado porque esa versión del paquete no puede
  reproducirse.
- La Source integrada no admite `--ref`, y la CLI lo rechaza explícitamente.
- En una Source externa, `latest` puede seguir una ref mutable segura explícita. Una
  ref que sea un commit inmutable debe usar una política fija que coincida con ese
  commit.
- Un manifiesto escrito por otro Agent Depot sigue siendo cargable. Un Skill integrado
  fijado a una versión distinta aparece como desconocido en `update check` ("pinned to
  Agent Depot X; running Y") e `install --manifest` lo omite. Los demás Skills siguen
  funcionando.

**Formato portable.** Se admite un directorio `agents/` relativo al Skill. Sus archivos
permanecen dentro del árbol del Skill seleccionado y se instalan en
`.agents/skills/<skill>/agents/`; Agent Depot no lo trata como un directorio `agents/`
a nivel de Host. Los demás directorios de nivel superior específicos de un Host
(`.claude`, `.codex`, `.opencode`, `.pi`, `extensions`, `plugins` y `mcp`) quedan fuera
del formato portable V1.

#### Previsualización, confirmación y conflictos

La CLI lee el árbol inmutable del Skill seleccionado antes de pedir `--yes`.

- Rechaza las incompatibilidades portables antes de la confirmación o de cualquier
  escritura, y el error muestra la ruta de origen rechazada y el motivo.
- Una previsualización correcta lista los archivos exactos seleccionados, incluidos los
  archivos `agents/` relativos al Skill admitidos. Solo un `--yes` confirmado instala.
- La identidad y el contenido del destino inspeccionados se vuelven a comprobar justo
  antes del reemplazo. Si cambiaron, la instalación se aborta sin mover el destino.
- Las Sources Git externas se refrescan solo tras la confirmación.

Agent Depot copia el árbol completo del Skill byte a byte y conserva los modos
ejecutables. Antes de la confirmación inspecciona las ubicaciones de Host existentes y
muestra los conflictos. Solo se inspeccionan `.agents/skills/<name>` y
`.claude/skills/<name>` en busca de un Skill existente; no se busca ninguna otra ruta de
Host.

| Ruta existente | Qué ocurre |
| --- | --- |
| Contenido idéntico | Agent Depot lo adopta en su sitio. |
| Skill ya registrado como gestionado | Cámbialo con `update apply`, no con una reinstalación. |
| Ruta registrada como instalación gestionada de otro Skill | Se rechaza incluso con `--overwrite --yes`; no cambia ninguna ruta. |
| Directorio real sin seguimiento con contenido distinto | Se rechaza por defecto. El reemplazo requiere `--overwrite` y `--yes`. |
| Directorios reales en ambas ubicaciones inspeccionadas | Se rechaza por defecto. Con `--overwrite --yes`, el árbol seleccionado se instala en la ubicación canónica (o se conserva cuando ya coincide), el directorio de Claude pasa a ser el enlace de directorio gestionado y cada directorio reemplazado conserva su propia copia de seguridad. |
| Enlace de directorio de Claude | Se rechaza por defecto. Con `--overwrite --yes`, un enlace cuyo propio destino llega a la ubicación canónica sin atravesar un componente se conserva; cualquier otro enlace, incluido uno que atraviese un directorio, se reemplaza sin copia de seguridad y la previsualización nombra su destino anterior. Un destino absoluto en Windows no permite establecer si la entrada es un junction o un enlace simbólico de directorio, así que la previsualización la nombra enlace de directorio; un destino relativo se nombra enlace simbólico de directorio. |
| Enlace simbólico en la ubicación canónica, una ruta que no es un directorio, archivo especial o árbol inseguro | Se rechaza (falla en cerrado). La previsualización indica el rechazo y su motivo, así que nunca anuncia un reemplazo que no ocurre. |

Una carrera entre la previsualización y la mutación también falla en cerrado.

#### Sobrescribir con copia de seguridad

```sh
agent-depot install --scope project --source builtin:agent-depot \
  --skill agent-depot-apprecipe --host pi --version latest --portable-v1 --overwrite --yes
```

Sin `--yes`, no cambia ningún archivo ni estado de instalación. Con ambos indicadores,
la previsualización lista cada ruta que cambiará con su acción y el patrón de copia de
seguridad `.agent-depot-backup-<generated-suffix>` junto a cada directorio reemplazado;
un destino inseguro indica en su lugar el rechazo y su motivo. El mismo contrato se
aplica a `--scope user-global`.

1. Agent Depot mueve cada directorio original exacto a una copia de seguridad
   persistente junto a él.
2. Instala el árbol inmutable de la previsualización en la ubicación canónica y
   reemplaza una ubicación de Claude por el enlace de directorio gestionado.
3. La CLI imprime cada ruta de copia de seguridad retenida. Agent Depot nunca borra
   automáticamente una copia de seguridad correcta.

Si falla el reemplazo o la escritura del manifiesto o del estado global, Agent Depot
restaura el original en el mismo proceso antes de devolver el error. La reversión
verifica la copia de seguridad retenida y el contenido del reemplazo antes de borrar el
reemplazo, y falla en cerrado cuando alguno cambió.

Estas son las comprobaciones de sistema de archivos portables más fuertes disponibles,
no un compare-and-swap atómico entre procesos. Un escritor externo aún puede competir
después de la última comprobación, por lo que Agent Depot no afirma serializar
escritores concurrentes. Esto no es recuperación ante cierres inesperados: un fallo del
proceso después de mover el original puede dejar el directorio `.agent-depot-backup-*`
retenido sin un estado de reemplazo garantizado. Para recuperar:

1. Detén la CLI.
2. Inspecciona la copia de seguridad y el destino.
3. Renombra la copia de seguridad retenida a la ruta de instalación prevista.
4. Vuelve a ejecutar la instalación.

Los métodos de instalación externos se ejecutan solo después de que la transacción del
sistema de archivos y del estado del ámbito seleccionado haya tenido éxito.

#### Instalar con otro nombre

Cuando un Skill choca con uno que ya tienes, puedes instalarlo con un alias en lugar de
reemplazarlo:

```sh
agent-depot install --scope user-global --source git:<source-id> --skill skills/review \
  --as review-strict --host claude --version latest --portable-v1 --yes
```

El alias es un nombre en kebab-case en minúsculas de 1 a 64 caracteres. El Skill se
instala en `.agents/skills/<alias>` con solo el valor `name:` de su `SKILL.md`
reescrito al alias, y el enlace de Claude también usa el alias. La previsualización
muestra el alias, la carpeta, el enlace y la reescritura del nombre. Agent Depot rechaza
un alias no válido, un alias que ya es una carpeta existente u otra instalación
gestionada, un Skill propiedad de una App con cualquiera de los dos nombres, y `--as`
junto con `--manifest`.

El alias se mantiene con la instalación. Una actualización escribe la carpeta del alias
reescribiendo solo el nuevo `name:`, y `update check` la da por actualizada justo
después; una edición local sigue necesitando la confirmación de sobrescritura. La
eliminación y añadir o quitar Hosts actúan sobre la carpeta del alias y su enlace, nunca
sobre un directorio de Skill con el nombre original. El manifiesto de proyecto y los
Profiles conservan el alias.

#### El manifiesto de proyecto

Una instalación de proyecto confirmada escribe `agent-depot.json` en la raíz del
proyecto. Guarda la identidad integrada o la URL canónica externa, la ruta del Skill, la
política de versión y los Hosts. Por eso `install --scope project --manifest` puede
reinstalar a partir de él sin el catálogo global de Sources, por ejemplo en un checkout
nuevo. Los manifiestos portables rechazan las Sources de ruta local, porque su identidad
no puede resolverse en otra máquina. Las entradas de manifiesto que nombran una ruta
local externa se rechazan con un error de fuente no admitida. Las Sources por URL siguen
siendo autocontenidas.

Cada selección del manifiesto se inspecciona antes de la previsualización. Una selección
cuyo destino ya tiene contenido distinto se rechaza salvo que pases `--overwrite --yes`,
y el error nombra la ruta en conflicto y su motivo. Con ambas opciones cada selección usa
el mismo plan de sobrescritura, la misma copia de seguridad retenida y el mismo rollback
que una instalación individual, y la previsualización enumera cada ruta y cada copia. Sin
`--overwrite` un conflicto se rechaza como antes. Si falla un paso de instalación o la
escritura del manifiesto, Agent Depot revierte las selecciones que esta ejecución ya
había cambiado e informa del error original; cuando también falla una reversión, el error
nombra cada fallo de reversión. Un método de instalación externo se ejecuta solo después
de guardar el manifiesto, así que si el método falla, los archivos instalados y el
manifiesto guardado permanecen, y el error indica que se retuvieron porque los efectos
secundarios del método no pueden revertirse.

Claude se expone mediante un enlace de directorio gestionado a la instalación canónica
`.agents/skills/<skill>` (enlace simbólico relativo en POSIX, junction de destino
absoluto en Windows). La previsualización nombra ese tipo de enlace para tu plataforma y,
si la creación falla, el error nombra el enlace, su ruta y un único paso siguiente:
comprueba que la ruta está en un volumen NTFS local y que existe el directorio canónico
en Windows, o que el proceso puede crear enlaces simbólicos de directorio en el
directorio de destino en el resto de plataformas.

### Métodos de instalación proporcionados por el usuario

Un Skill puede instalarse ejecutando un comando que proporcionas tú o su Source, en
lugar de solo copiar archivos. Un método es un comando, nunca una cadena de shell.

#### Configurar un método para una instalación

Una instalación directa de proyecto o global de usuario puede definir su método de
instalación antes de la primera instalación con `--method <json>`. El valor debe ser un
único objeto JSON de método estricto:

```sh
agent-depot install --scope user-global --source builtin:agent-depot \
  --skill agent-depot-apprecipe --host pi --version latest \
  --method '{"kind":"command","argv":["node","scripts/install.mjs"],"cwd":"tools"}' \
  --portable-v1 --yes
```

Agent Depot guarda el método como `methods.install`. Tiene prioridad sobre los metadatos
de la Source y se ejecuta a partir de un vector de argumentos sin shell. La
previsualización muestra el comando y los cambios previstos antes de que confirmes. Esta
opción solo configura el método de instalación; la ejecución de actualizaciones no
forma parte de este ciclo de vida.

#### Métodos persistidos

Una selección de proyecto puede conservar métodos portables de instalación y de futura
actualización en su campo `methods`:

```json
{
  "source": { "kind": "external", "url": "https://example.com/skills.git", "ref": "main" },
  "path": "portable/example",
  "version": { "policy": "latest" },
  "hosts": ["pi"],
  "methods": {
    "install": { "kind": "command", "argv": ["node", "scripts/install.mjs"], "cwd": "tools" },
    "update": { "kind": "command", "argv": ["node", "scripts/update.mjs"] }
  }
}
```

La misma forma de selección se guarda bajo `userGlobalInstallations` en el estado global
de usuario compartido `sources.json`.

- `methods.install` tiene prioridad sobre un método que declare la Source seleccionada.
  El método de la Source se usa solo cuando no hay ningún método de instalación
  configurado.
- El método `update` configurado, por ahora, solo se persiste. La ejecución de
  actualizaciones pertenece al flujo de actualización.

#### Métodos declarados por la Source

Una Source puede declarar un método de instalación solo mediante un archivo de metadatos
JSON explícito dentro del Skill seleccionado: `.agent-depot.json`,
`agent-depot-method.json` o `installation-method.json`. Nunca lee un método de la prosa
de `SKILL.md`. El archivo contiene el objeto de método o `{ "method": { ... } }`:

```json
{ "method": { "kind": "command", "argv": ["executable", "arg"], "cwd": "optional/project-relative-directory" } }
```

El ejecutable debe ser un nombre de comando seguro y simple, y `cwd` debe permanecer
bajo la raíz del proyecto tras resolver con realpath. Agent Depot lee los metadatos del
mismo snapshot inmutable del árbol que muestra la previsualización, no de una relectura
mutable de la última versión. Un método confirmado sigue pasando por la validación de
compatibilidad, la instalación canónica y la ruta del enlace simbólico de Claude.

#### Reglas y riesgos

- Antes de que se ejecute cualquier método configurado o de una Source, la CLI
  previsualiza el argv exacto, el directorio de trabajo resuelto del proyecto o global
  de usuario, los archivos seleccionados y las ubicaciones de instalación previstas.
  Exige un `--yes` explícito. Si rechazas la previsualización, no se instala nada y no
  se ejecuta ningún método.
- Un método es un único comando portable, sin variantes específicas de sistema
  operativo. Se rechazan los intérpretes de shell y la sintaxis de shell.
- La configuración no debe contener credenciales literales. La validación rechaza
  patrones evidentes de credenciales en la medida de lo posible y no puede detectar todos
  los secretos, así que sigues siendo responsable de mantener los secretos fuera de los
  argumentos y de los archivos del repositorio.
- Un método confirmado se ejecuta como código arbitrario de un proceso hijo, sin sandbox.
  Puede cambiar cualquier ubicación del sistema de archivos o sistema externo al que
  llegue ese proceso. Agent Depot no puede previsualizar ni revertir esos efectos.
- Agent Depot persiste la instalación del Skill gestionado y el manifiesto o estado
  antes de ejecutar el método. Si el método falla, esos registros permanecen.
- Se rechazan las instalaciones por lotes que contengan un método, porque los efectos
  arbitrarios de un proceso hijo no pueden revertirse.

### Gestionar Skills instalados

Estos comandos actúan sobre Skills gestionados globales de usuario. Cada `<id|path>` es
la ruta exacta del Skill, o su último segmento de ruta cuando es único. Las selecciones
desconocidas o ambiguas fallan antes de cambiar nada.

#### Eliminar un Skill

```sh
agent-depot skill remove <id|path>... --yes
```

Esto elimina los Skills seleccionados sin tocar su Source. Es solo global de usuario:
Agent Depot nunca lee ni cambia instalaciones y manifiestos de proyecto, y conserva la
caché de Git.

1. El comando previsualiza cada borrado, con advertencias de adoptado y modificado.
2. Requiere `--yes` y vuelve a comprobar los destinos.
3. Borra los archivos y sus registros de instalación.

Si la instalación registrada del Skill se verifica como ausente, la previsualización
ofrece en su lugar una acción explícita `forget missing installation record`. Confirmarla
elimina solo ese registro obsoleto y nunca elimina archivos. Los archivos existentes
(incluida cualquier ubicación de Claude), los ancestros inseguros, los registros
solapados ambiguos y los errores del sistema de archivos fallan en cerrado. Una vez
olvidado el registro, puedes seleccionar e instalar de nuevo el Skill con el flujo
normal.

#### Añadir Hosts a un Skill instalado

```sh
agent-depot skill host add <id|path> --host <host>... --yes --confirm-additional-host
```

Esto expone un Skill global de usuario ya instalado a más Hosts sin cambiar su contenido
ni su versión, y registra los nuevos Hosts.

- Los Hosts distintos de Claude comparten la ubicación canónica
  `~/.agents/skills/<skill>`. Claude usa un enlace de directorio gestionado hacia ella
  (enlace simbólico relativo en POSIX, junction de destino absoluto en Windows), así que
  lo único que el comando crea es un enlace de Claude ausente. La previsualización
  nombra ese tipo de enlace para tu plataforma.
- La previsualización lista las nuevas ubicaciones. Como expone el Skill a más Hosts,
  necesita `--yes` y `--confirm-additional-host`.
- Rechaza una ubicación de Claude que ya contenga algo distinto del enlace gestionado, y
  un Skill que no esté instalado en la ubicación canónica (exponerlo requeriría
  copiarlo).

#### Quitar Hosts de un Skill instalado

```sh
agent-depot skill remove <id|path> --host <host>... --yes
```

Esto quita solo esos Hosts. Solo puede borrarse así el enlace de directorio gestionado de
Claude. El directorio canónico respalda a todos los Hosts restantes (incluido el enlace
de Claude), así que permanece hasta que se quita el último Host. Quitar todos los Hosts
registrados es una eliminación completa, con las advertencias habituales de adoptado y
modificado. Agent Depot vuelve a comprobar los destinos antes de borrar y actualiza el
registro después. Las instalaciones de proyecto no se ven afectadas.

### Instalaciones existentes (no gestionadas)

Un Skill no gestionado es un directorio real de Skill en una ubicación global de usuario
de Skills (`~/.agents/skills` o `~/.claude/skills`) para el que Agent Depot no tiene
registro.

- **Informar.** `agent-depot update check --scope user-global` los lista como
  `Unmanaged`; consulta [Actualizaciones](#actualizaciones).
- **Adoptar.** Instalar un Skill cuya Source coincide exactamente con el directorio en
  disco lo adopta en su sitio (consulta
  [Previsualización, confirmación y conflictos](#previsualización-confirmación-y-conflictos)).
  La TUI adopta un Skill no gestionado con `A` o `Enter` en Installations.
- **Eliminar.** `agent-depot uninstall --unmanaged-skill <exact-global-path> --yes`;
  consulta [Desinstalar](#desinstalar).

### Desinstalar

La desinstalación es solo global de usuario y nunca lee ni cambia manifiestos de
proyecto. Cada borrado del sistema de archivos necesita `--yes` tras la previsualización
completa. Las opciones son independientes:

| Opción | Qué hace |
| --- | --- |
| `--skills` | Elimina todos los Skills gestionados globales de usuario y concilia sus registros de instalación. |
| `--unmanaged-skill <exact-global-path>` | Elimina solo los directorios reales no gestionados que indiques, bajo `~/.agents/skills` o `~/.claude/skills`. |
| `--data` | Elimina el archivo de estado del catálogo y la configuración y el archivo de categorías de Sources. Si conservas los Skills, quedan sin seguimiento. |
| `--cli` | Imprime el traspaso al gestor de paquetes para eliminar la CLI persistente. |

Cuando omites un indicador, Agent Depot conserva lo que cubre: los Skills y los datos del
catálogo se preservan. `uninstall` siempre conserva las cachés de Sources Git; borra las
que no se usen con [`source prune`](#borrar-las-copias-en-caché-sin-uso). Agent Depot
nunca ejecuta ni deduce un gestor de paquetes: `uninstall --cli` imprime los comandos exactos
(`npm uninstall --global @iseoane/agent-depot`,
`pnpm remove --global @iseoane/agent-depot`). Las ejecuciones con `npx` o `pnpm dlx` no
necesitan desinstalación, solo una entrada de caché.

**Eliminación de no gestionados.** Nunca busca ni deduce una Source. Rechaza enlaces
simbólicos, rutas transitorias y de copia de seguridad, árboles inválidos, rutas
gestionadas y solapamientos. La previsualización advierte de que Agent Depot no puede
garantizar la recuperación sin una Source resoluble. Tras la previsualización, Agent
Depot mueve el árbol sin cambios a una ruta de staging en el mismo directorio padre y
solo entonces lo borra de forma permanente.

**Comprobaciones antes de borrar.** Justo antes de cada eliminación destructiva, Agent
Depot relee los registros de instalación gestionados y falla en cerrado si cambiaron o
ahora reclaman la ruta seleccionada. El almacén de estado de Sources serializa las
actualizaciones cooperantes, pero un proceso que no coopere aún puede competir entre la
comprobación final y el renombrado o borrado del sistema de archivos. Si falla el
staging, Agent Depot restaura la ruta original cuando conoce el resultado. En caso
contrario conserva la ruta de staging e informa de un error de estado incierto.

## Actualizaciones

Comprueba un ámbito de instalación antes de aplicar actualizaciones. Los dos ámbitos son
independientes:

```sh
agent-depot update check --scope project
agent-depot update check --scope user-global
```

### Qué informa la comprobación

La comprobación informa de los Skills gestionados en tres grupos:

| Grupo | Significado |
| --- | --- |
| `Updateable` | Hay una versión más reciente disponible. |
| `Current` | Ya está en la versión disponible. |
| `Unknown` | Agent Depot no pudo evaluar con seguridad la selección registrada, por ejemplo porque no está disponible la evidencia de su Source o versión. Sigue gestionado pero no puede actualizarse. |

Solo con `--scope user-global`, la comprobación informa además de:

- **`Unmanaged`**: directorios reales de Skill encontrados en ubicaciones absolutas
  exactas bajo las raíces globales de usuario admitidas. No son candidatos de
  actualización, no se cuentan en los recuentos de estado gestionado y nunca se buscan
  mediante una Source. Las comprobaciones de proyecto no inventarían directorios no
  gestionados.
- **Entradas omitidas o inseguras**, mostradas por separado con orientación. No son
  entradas `Unmanaged` ni candidatas a eliminación. Pueden ser enlaces simbólicos, raíces
  o archivos de Skill inseguros, o rutas transitorias de Agent Depot. Inspecciónalas
  manualmente. Eliminar un Skill no gestionado necesita su propia previsualización de
  ruta exacta y confirmación explícita; consulta [Desinstalar](#desinstalar).
- **Packages.** La comprobación evalúa cada Package registrado. Un Package con estado de
  versión `unknown` nunca se ofrece como actualización. El ámbito de proyecto nunca lee
  ni selecciona un Package.

### Aplicar actualizaciones

Aplica todos los Skills actualizables, o selecciona algunos por su ID de actualización
impreso, su índice numérico o una ruta de Skill no ambigua:

```sh
agent-depot update apply --scope project --all --yes
agent-depot update apply --scope user-global --skill 0 --yes
agent-depot update apply --scope user-global --package git:<source-id>::pi:. --yes
```

- Aplicar siempre previsualiza primero cada candidato seleccionado. `--yes` es
  obligatorio y confirma cada candidato de forma independiente. Sin él, no cambia ningún
  archivo ni estado.
- Agent Depot señala las instalaciones modificadas y nunca las sobrescribe sin esa
  confirmación explícita.
- Los Skills de versión desconocida se notifican pero no pueden seleccionarse.
- Los fallos independientes se resumen después de que terminen los demás candidatos.
- Los comandos de actualización externos muestran su vector de argumentos exacto, el
  directorio de trabajo, el destino y los cambios declarados, con una advertencia de que
  Agent Depot no puede verificar ni revertir sus efectos secundarios.

Con `--scope user-global`, `update apply` también acepta `--package <selection>`
repetible, y `--all` incluye los Packages actualizables. Los Packages se ejecutan
después de los Skills y las Apps. Cada Package seleccionado previsualiza su plan
congelado. Cuando falta el recibo de actualización de un Package, ejecuta por separado
`package approve --action update` antes de que se ejecute la CLI del Host.

**Rutas controladas por el repositorio.** Un Skill registrado en una ruta de proyecto no
canónica (fuera de `.agents/skills/<name>` y `.claude/skills/<name>`) está controlado por
el repositorio, así que `--yes` por sí solo no lo actualiza. La previsualización imprime
la ruta relativa. Repite la orden con `--confirm-path`, una vez por cada ruta de ese tipo:

```sh
agent-depot update apply --scope project --all --yes --confirm-path vendor/alpha
```

Las actualizaciones de Apps se describen en [Apps](#apps).

## Apps

Una App es una aplicación global de usuario que gestionas mediante una App recipe, un
archivo JSON que escribes tú. Las Sources nunca proporcionan recipes y Agent Depot nunca
las reescribe.

### Recipes: ubicación, validación y aprobación

Coloca las recipes en el directorio `apps/` junto al `sources.json` de cada usuario:

- Linux y WSL: `${XDG_STATE_HOME:-~/.local/state}/agent-depot/apps`
- Windows: `%APPDATA%\Agent Depot\apps`

```sh
agent-depot app schema
agent-depot app validate /path/to/example.json
agent-depot app list
agent-depot app approve example --yes
```

1. `app validate` previsualiza cada argv declarado y su ejecutable resuelto. Nunca
   aprueba una recipe (`validate --yes` se rechaza) y termina con código distinto de cero
   para recipes inválidas. El esquema describe la estructura; `validate` además aplica
   la seguridad de argv y la semántica de la expresión regular.
2. Revisa esa previsualización y después ejecuta `app approve <name> --yes`. La
   aprobación autoriza los comandos de versión de la recipe, no solo un comportamiento de
   solo lectura.
3. `app list` nunca aprueba recipes. Muestra las recipes inválidas con sus motivos.

Los recibos de aprobación son archivos privados escritos de forma atómica en el
directorio hermano `app-approvals/`. Están asociados a la ruta canónica del archivo y al
hash exacto de su contenido. Si los bytes cambian, hace falta aprobar de nuevo; si
restauras los bytes aprobados, se restaura la aprobación.

Las recipes de otra plataforma se notifican como no aplicables y nunca se ejecutan. WSL
cuenta como Linux. Nunca ejecuta ejecutables cuyo realpath esté bajo `/mnt/<drive>/` y
omite esos candidatos del PATH al buscar ejecutables de Linux. Los comandos lanzan el
candidato del PATH, no el realpath, para que los shims y los binarios multicall
conserven su identidad.

### Campos de una recipe

Los campos obligatorios son `name`, `install`, `update`, `uninstall` y `version`.

- Un paso del ciclo de vida contiene `argv`, `manual` o ambos. Agent Depot nunca ejecuta
  el texto de `manual`.
- `version` contiene un `argv` seguro sin shell y un `pattern` de expresión regular de
  JavaScript con un grupo de captura. Una comprobación de versión sin éxito o no
  resoluble significa que la App no está instalada.
- Los comandos se ejecutan desde el directorio personal del usuario.

#### Varios comandos en un paso

Un paso del ciclo de vida que necesita varios comandos lista los adicionales en `then`,
después de su propio `argv`:

```json
"install": {
  "argv": ["npm", "install", "-g", "example-tool"],
  "then": [{ "argv": ["example-tool", "completion", "install", "--yes"] }]
}
```

- `then` funciona en `install`, `update`, `uninstall` y en cada paso de Host de
  `setup`/`teardown`. Necesita el `argv` del paso. Cada entrada contiene solo un `argv`,
  que sigue las mismas reglas de seguridad.
- Las previsualizaciones muestran cada comando como `<step>.then[n]`, por ejemplo
  `install.then[1]` o `setup.pi.then[1]`.
- Los comandos se ejecutan en orden después de que `argv` tenga éxito. El paso es una
  unidad.
- El primer comando que falla, o que no puede arrancar, detiene el paso. La comprobación
  de versión no se ejecuta y el seguimiento no cambia.
- Un fallo de `then` puede dejar el efecto del paso aplicado en parte. El seguimiento
  queda como estaba: una actualización mantiene la versión anterior registrada, una
  desinstalación sigue registrada, y una instalación, `setup` o `teardown` no registra
  nada. Vuelve a ejecutar el paso cuando hayas corregido la causa.
- `--manual-done` da fe del texto `manual` del paso y nunca ejecuta comandos `then`.
  Cuando un paso tiene `argv`, `manual` y `then`, redacta el texto `manual` para que
  también cubra los comandos `then`.
- Una recipe que usa `then` necesita Agent Depot 0.6.20 o posterior. Las versiones
  anteriores la rechazan como campo no admitido.

### Instalar, actualizar y desinstalar

```sh
agent-depot app install example          # solo previsualiza; termina con código distinto de cero hasta confirmar
agent-depot app install example --yes
agent-depot app update example --yes
agent-depot app uninstall example --yes
agent-depot app setup example --host pi --host codex --yes
agent-depot app teardown example --host pi --yes
```

Cada paso previsualiza su argv o texto manual, el ejecutable resuelto, el directorio de
trabajo personal y el entorno.

**Alternativa manual.** Si el `argv` propio de un paso no puede lanzarse, Agent Depot
recurre al texto `manual` del paso. Un código de salida distinto de cero nunca activa la
alternativa; Agent Depot lo notifica con stdout y stderr. Un comando `then` que no puede
lanzarse hace fallar el paso y no recurre a `manual`. Cuando un paso recurre a la
alternativa, ejecuta tú mismo las instrucciones manuales mostradas y después da fe de
que se completó, sin volver a ejecutar `argv`:

```sh
agent-depot app install example --manual-done --yes
agent-depot app uninstall example --manual-done --yes
```

`--yes` por sí solo no da fe de la finalización manual. Recuerda que `--manual-done` no
ejecuta comandos `then`.

**Seguimiento.**

- La instalación registra una versión solo cuando la comprobación de versión tiene éxito.
- La desinstalación mantiene el seguimiento mientras la comprobación de versión siga
  teniendo éxito.
- `agent-depot app uninstall example --forget --yes` elimina el seguimiento sin ejecutar
  ningún comando de la recipe, incluso si la recipe ya no existe.
- Agent Depot guarda un registro atómico por App en el directorio hermano
  `app-installations/`.
- La desinstalación no ejecuta el teardown de Host de forma implícita.

**Comandos no interactivos.** Los comandos del ciclo de vida de las Apps ignoran stdin
(EOF), igual que el ejecutor de comandos de Skills, y no tienen tiempo límite de
ejecución. Las recipes deben usar indicadores no interactivos; coloca los instaladores
que necesitan un terminal en pasos `manual`. EOF hace que los avisos que leen stdin
fallen en lugar de esperar, pero un proceso que ignora EOF aún puede bloquearse y debes
cancelarlo tú. Agent Depot limita a 1 MiB cada uno el stdout y el stderr capturados de
una App, y los fallos muestran solo los últimos 4 KiB.

### Setup y teardown para Hosts

`app setup` y `app teardown` aceptan solo los Hosts que la recipe declara para esa
acción.

- Agent Depot previsualiza todos los pasos seleccionados antes de ejecutar ninguno.
- Cada Host obtiene su propio resultado, y un fallo no detiene a los demás Hosts.
- Para la finalización manual, vuelve a ejecutar el Host seleccionado con
  `--manual-done --yes`. Esto comprueba la versión de la App, no la conexión con el Host.
- Las acciones de Host nunca cambian el seguimiento de la App instalada.

### Actualizar Apps

`app list` y `update check --scope user-global` resuelven las últimas versiones desde
GitHub Releases, npm o el `latest.argv` aprobado. Una búsqueda ausente o fallida es
`unknown` y nunca se ofrece como actualización. Las solicitudes HTTP públicas no envían
credenciales, rechazan redirecciones, limitan las respuestas a 1 MiB y vencen a los
cinco segundos. Los fallos de búsqueda muestran su motivo (redirección, límite de
tasa, estado HTTP, tiempo de espera, respuesta demasiado grande o inválida). `app list`
comprueba las Apps de forma concurrente y conserva el orden del listado, y el fallo de
una App no oculta otras Apps ni actualizaciones de Skills.

```sh
agent-depot update apply --scope user-global --all --yes
agent-depot update apply --scope user-global --skill 0 --app example --yes
agent-depot app update example --manual-done --yes
```

- `--all` incluye Apps y Skills. Repite `--app <name>` para seleccionar Apps junto a
  Skills.
- Las actualizaciones de Apps se ejecutan **después de los Skills** en el mismo lote.
- Las Apps son solo globales de usuario; `--all --scope project` omite las Apps.
- Agent Depot previsualiza cada paso seleccionado antes de la confirmación del lote. Los
  fallos independientes no detienen las demás actualizaciones.
- Completa por separado los resultados manuales de un lote con
  `app update --manual-done`.

**Qué registra una actualización.** La versión que confirma el comando de versión de la
recipe, no la respuesta del registro. Una actualización necesita una versión distinta; una
versión sin cambios falla sin reescribir el seguimiento instalado. Una `v` inicial, o un
cambio solo en los metadatos de compilación de SemVer, cuenta como sin cambios, igual que
en las comprobaciones de disponibilidad. Un resultado correcto muestra
`installed <old> -> <new> (latest <latest>)`, incluso cuando `<new>` difiere de
`<latest>`.

**Actualizaciones manuales.** Una previsualización o alternativa de actualización manual
confirmada guarda evidencia privada de versión en el directorio hermano
`app-pending-updates/`, de modo que una llamada posterior con `--manual-done` pueda
comparar con la versión previa a la actualización. Una finalización manual atestiguada
consume esa evidencia incluso si falla; obtén una nueva previsualización confirmada antes
de reintentar.

**Comparación de versiones.** La comparación SemVer estricta ignora una `v` inicial,
ordena las prereleases y no ofrece una degradación cuando la versión instalada es igual o
posterior a la última. Las versiones que no son SemVer usan desigualdad opaca y **pueden
ofrecer una degradación**. `/releases/latest` de GitHub excluye borradores y
prereleases; npm usa `dist-tags.latest` de los metadatos del paquete.

### Eliminar una App recipe

En la TUI, eliminar una App recipe comprueba primero su comando de versión aprobado y su
estado de seguimiento.

1. Si la App está instalada o registrada, la TUI ofrece el flujo de desinstalación
   existente. `n` cancela la eliminación, y una desinstalación fallida conserva la
   recipe.
2. Tras una desinstalación verificada (o cuando la App no está instalada), una
   previsualización separada confirma el borrado exclusivo del archivo o enlace de la
   recipe.

Los datos de la App y la configuración de Hosts nunca se eliminan de forma implícita.
Repara una recipe inválida antes de comprobar el estado de su App. Una recipe de otra
plataforma sigue siendo eliminable aunque aquí haya una App registrada con el mismo
nombre. El estado registrado solo protege una recipe que se aplica aquí, o el archivo
exacto de recipe desde el que se instaló la App.

## Packages

Un Package es un bundle nativo del Host que Agent Depot encuentra dentro de una Source
registrada. Existen dos tipos:

- **Un paquete de Pi**: un `package.json` con una clave `pi` o la palabra clave
  `pi-package`, o un repositorio con un directorio específico de Pi (`extensions/`
  o `prompts/`).
- **Un plugin de Claude Code**: un `.claude-plugin/plugin.json` vinculado por un
  `.claude-plugin/marketplace.json` dentro del repositorio.

Los directorios `skills/` y `themes/` también son ubicaciones predeterminadas de Claude
Code, por lo que un paquete de Pi convencional necesita un directorio específico de Pi.
Por eso un repositorio corriente de Skills compartidos no se identifica como paquete de
Pi. Un mismo repositorio puede ser ambos tipos, como `pstack-claude`.

V1 solo admite los Hosts Pi y Claude Code. El empaquetado de Codex y OpenCode, los
paquetes de Pi procedentes de npm y los Packages de ámbito de proyecto quedan aplazados
(consulta [Limitaciones](#limitaciones)).

### Cómo gestiona Agent Depot un Package

Agent Depot no copia el contenido de un bundle. En su lugar:

1. Lee el manifiesto del bundle en un inventario de componentes tipado.
2. Deriva los comandos propios del Host a partir de esa declaración.
3. Los ejecuta mediante el ejecutor de comandos sin shell tras tu aprobación.
4. Lee el estado instalado de archivos propiedad del Host. Nunca escribe esos archivos.

El Host posee lo que está instalado. Agent Depot posee el registro de selección y el
recibo de lo que delegó. Mientras un Package está seleccionado o confirmado como
instalado, sus Skills declarados no pueden adoptarse ni instalarse por separado. Un
descriptor descubierto, por sí solo, no reserva sus Skills.

**De dónde procede el estado instalado.**

- **Pi.** El ajuste `packages` de `~/.pi/agent/settings.json` identifica un paquete
  configurado. Agent Depot verifica después el checkout bajo `$PI_CODING_AGENT_DIR/git`
  (o `~/.pi/agent/git` si la variable no está definida): la raíz del checkout, `origin`,
  el commit `HEAD` y el `package.json` de ese commit.
- **Claude Code.** Agent Depot lee los archivos de estado de plugins y marketplaces.

**Cuando el checkout de Pi no puede verificarse por completo.**

- Si no puede verificar la raíz, el origen o `HEAD`, el Package sigue instalado, pero su
  versión no está disponible.
- Si los cambios locales hacen que el checkout esté modificado, Agent Depot sigue
  mostrando la versión de `HEAD`, pero retiene el commit, así que Updates indica
  `cannot assess`. Installations y `package inspect` marcan esa etiqueta como
  `(HEAD; local changes)`, y la fila de Installations muestra
  `update not checked · local changes`. Updates no ofrece el Package para actualizar.
  Cuentan tanto los cambios en archivos controlados como los archivos sin seguimiento;
  Agent Depot no ignora archivos de bloqueo ni otros archivos locales.
- La versión del manifiesto sirve para mostrar información, pero no demuestra que el
  checkout coincida con la Source seleccionada. La evaluación de actualizaciones compara
  el commit de un checkout limpio con el commit disponible de la Source. Cuando difieren y
  las versiones de los manifiestos no demuestran ya una actualización, la comprobación
  necesita el historial de commits de la Source para ordenarlos. Descarga ese historial,
  sin árboles ni contenido de archivos (un servidor sin filtros también los envía), en la
  copia en caché, lo que necesita acceso a la red. Sin el historial el estado es
  `cannot assess` con el motivo. Installations y `package inspect` nunca lo descargan:
  indican que la actualización no se comprobó. Un Package de Claude con versión en el
  manifiesto se rige solo por esa versión.

### Añadir una Source y descubrir sus bundles

El descubrimiento lee la copia Git en caché y nunca la refresca. El primer
descubrimiento de una Source cuya copia falta falla hasta que refresques esa Source:

```sh
agent-depot source add https://github.com/michael-denyer/pstack-claude.git
agent-depot source list
agent-depot source refresh git:<source-id> --yes
agent-depot package discover git:<source-id>
```

`package discover` imprime una línea por bundle de la Source junto con su inventario
de componentes. `pstack-claude` produce un bundle de Pi en la raíz del repositorio y
un bundle de Claude desde su marketplace dentro del repositorio:

```text
Package git:<source-id>::pi:.: pstack
Package git:<source-id>::claude:.#pstack: pstack
```

Cada línea de componente indica un tipo, una propiedad (`skill-category` o
`host-only`), un efecto y las rutas. Los agentes, los servidores MCP y los hooks
aparecen como `host-only`: Agent Depot los informa y los deja al Host.

En un plugin de Claude, esas mismas líneas, en la CLI y en la TUI, nombran lo que trae
el plugin:

- **Agentes** (`agents=`): los archivos `.md` de la carpeta `agents/` del plugin y sus
  subcarpetas, o solo lo que declare la clave `agents` del manifiesto. Un agente se
  nombra por el `name` de su frontmatter o, si no lo tiene, por su nombre de archivo.
- **Servidores MCP** (`servers=`): los nombres del `.mcp.json` del plugin y de
  `mcpServers` en el manifiesto. No se muestran comandos, argumentos, cabeceras ni
  valores de variables.
- **Hooks** (`events=`): los nombres de evento de `hooks/hooks.json` y de `hooks` en el
  manifiesto. No se muestran sus comandos.

Un archivo declarado que esté en otro sitio se muestra por su ruta. Una copia en caché
hecha por una versión anterior carece de estos archivos hasta que pueda descargarlos:
mientras tanto los agentes se nombran por sus archivos, y los servidores MCP y los
hooks por las rutas de sus archivos.

### Seleccionar, aprobar y ejecutar una acción de ciclo de vida

Una selección es `<source-id>::<bundle-path>` más `--host`, o una selección
cualificada por Host `<source-id>::<host>:<bundle-path>`. La ruta de un bundle de
Claude termina en `#<plugin-name>` cuando la Source ofrece más de un plugin.

`approve` es por acción. Escribe el recibo de la declaración exacta de esa única
acción, por lo que aprobar `install` no autoriza `update`. `--yes` confirma la
ejecución y nunca sustituye a la aprobación. Planificar una acción de ciclo de vida
refresca primero la Source Git de la selección, de modo que el manifiesto
previsualizado es el que usan los comandos.

En un Package de Claude la aprobación cubre los manifiestos y además los archivos que
contienen sus servidores MCP y hooks: `.mcp.json` y `hooks/hooks.json` del plugin, y
cada archivo que su manifiesto o su entrada del marketplace declare en `mcpServers` o
`hooks`. Cambiar, añadir o quitar uno de ellos vuelve a pedir aprobación, y la
previsualización los enumera. Los scripts que llama un hook y los demás archivos no
quedan cubiertos. Tampoco lo queda un archivo que solo declare el `plugin.json` de un
plugin situado bajo un directorio `beta`, `deprecated`, `in-progress` o `retired`; ese
`plugin.json` sí. Si uno de estos archivos no se puede leer (no se puede descargar su
contenido, supera el límite de tamaño, su ruta tiene una barra invertida o no es un
archivo normal, como un enlace simbólico), `install`, `update` y `uninstall` se rechazan indicando el archivo y el
motivo, y `package inspect` muestra el mismo motivo. `select` y `forget` siguen
funcionando.

```sh
# Paquete de Pi en la raíz del repositorio
agent-depot package inspect git:<source-id>::pi:. --host pi
agent-depot package install git:<source-id>::pi:. --host pi
agent-depot package approve git:<source-id>::pi:. --host pi --action install
agent-depot package install git:<source-id>::pi:. --host pi --yes

# Plugin de Claude Code desde el marketplace dentro del repositorio
agent-depot package inspect git:<source-id>::claude:.#pstack --host claude
agent-depot package approve git:<source-id>::claude:.#pstack --host claude --action install
agent-depot package install git:<source-id>::claude:.#pstack --host claude --yes
```

Los comandos `install`, `update` y `uninstall` imprimen la previsualización completa y
después terminan con código distinto de cero hasta que exista el recibo de la acción
y se indique `--yes`. La previsualización muestra el origen y el commit resueltos, el
descriptor, el inventario de componentes con su propiedad y efecto, cada comando del
Host con el nombre de su ejecutable, las coordenadas registradas que la acción puede
cambiar (`affects`), el directorio de trabajo, el entorno y cualquier advertencia.
Inmediatamente antes de la ejecución, Agent Depot vuelve a derivar la declaración y se
detiene con `stale plan` si el manifiesto, otro archivo que cubra la aprobación, el
commit, la identidad de instalación o
los comandos ordenados cambiaron desde la previsualización. Cuando el Host ya informa
del bundle como instalado, el plan no ejecuta ningún comando y solo registra la
selección.

Los comandos del Host para los dos Hosts de V1:

| Host | Instalar | Actualizar | Desinstalar |
| --- | --- | --- | --- |
| Pi | `pi install <source>` | `pi update <source>` | `pi remove <source>` |
| Claude Code | `claude plugin marketplace add <source>`, después `claude plugin install <plugin>@<marketplace>` | `claude plugin marketplace update <marketplace>`, después `claude plugin update <plugin>@<marketplace>` | `claude plugin uninstall <plugin>@<marketplace>` |

Agent Depot omite el paso `marketplace add` cuando el Host ya conoce el marketplace y
siempre nombra el marketplace en el verbo de actualización con ámbito. Cada acción de
V1 afecta solo a su propia selección.

### Estado instalado, versiones y eliminación

`package list` muestra cada selección registrada con su ID de instalación y la
evidencia de versión que Agent Depot registró. La evidencia en vivo procede de
`~/.pi/agent/settings.json` y `~/.claude/plugins/installed_plugins.json`, que Agent
Depot lee y nunca escribe. Un archivo de Host ausente es una vista vacía. Un archivo
desviado o ilegible deja la búsqueda afectada en `unknown` y nunca lanza una
excepción. Un paquete Git de Pi cuyo manifiesto no declara versión aún puede tener evidencia
de commit verificada. Si Agent Depot verifica la identidad del checkout, pero detecta
cambios locales, puede mostrar la versión del manifiesto de `HEAD`, pero no comparar
el checkout para buscar actualizaciones. Si no puede verificar la raíz, el origen o
`HEAD`, la versión instalada no está disponible. En ambos casos, el estado de
actualización es `cannot assess`, no `current`. Cuando el commit instalado ya no está
en la Source, por ejemplo porque se reescribió su historial, la comprobación de
actualizaciones compara en su lugar las versiones del manifiesto.

Una actualización registra una versión nueva solo cuando el estado del Host cambió de
una forma que Agent Depot puede verificar, es decir, cuando las dos observaciones
coinciden en una versión o en un commit hexadecimal y difieren, o cuando el Host pasó
de no tener nada instalado a instalado. Una actualización no verificable falla y deja
el registro intacto. `uninstall` delega el comando del Host y después elimina el
registro de selección:

```sh
agent-depot package approve git:<source-id>::pi:. --host pi --action uninstall
agent-depot package uninstall git:<source-id>::pi:. --host pi --yes
agent-depot package forget git:<source-id>::pi:. --host pi --yes
```

`forget` elimina solo el registro de selección de Agent Depot. No ejecuta ningún
comando del Host y deja la instalación del Host tal cual.

### Límites de los Packages

- Una selección de Claude de versión fija no puede delegarse. `claude plugin install`
  toma `<plugin>@<marketplace>` y no tiene hueco para un pin, así que planificar un
  `install` o `update` de Claude con una política de versión `fixed` falla en cerrado
  en lugar de reclamar un pin que el Host ignoraría. Usa `latest` para una selección
  de Claude, o un pin fijo para una selección de Pi, hasta que se verifique una forma
  de pin admitida por Claude.
- Un plugin de Claude sin vinculación a un marketplace dentro del repositorio se
  informa pero no es instalable.
- Agent Depot no usa la salida en prosa de la CLI del Host, incluido `pi list`, como
  evidencia de que un Package está instalado. Para Pi, combina el ajuste de solo lectura
  con la evidencia del checkout verificado. Para Claude, lee los archivos de estado del
  Host. Nunca escribe esos archivos del Host.

## Agent definitions

Una Agent definition es el archivo de subagente propio de un Host. Agent Depot la
descubre en una Source registrada y la instala a nivel global de usuario, solo para su
propio Host. Nunca convierte una definición del formato de un Host al de otro.

| Host | Se busca en la Source en | Se instala en | Campos obligatorios |
| --- | --- | --- | --- |
| Claude Code | `.claude/agents/**/*.md` | `~/.claude/agents/` | Frontmatter YAML `name` (sin `:`) y `description` |
| Codex | `.codex/agents/*.toml` (sin subcarpetas) | `~/.codex/agents/` | `name`, `description` y `developer_instructions` |
| OpenCode | `.opencode/agents/**/*.md` | `~/.config/opencode/agents/` | `description`; el nombre es por defecto la ruta sin `.md` |

Pi no documenta ningún archivo nativo de definición de agente, así que no está
soportado. En una Source limitada a un subdirectorio, estas carpetas se buscan dentro de
ese subdirectorio. La carpeta `agents/` del plugin de un Package no se ofrece aquí;
sigue perteneciendo a su Package.

```sh
agent-depot agent discover <source-id>
agent-depot agent install <source-id> <ruta-en-la-source>          # solo previsualiza
agent-depot agent install <source-id> <ruta-en-la-source> --yes
agent-depot agent list
agent-depot agent remove <host> <nombre-o-destino> --yes
```

`agent discover` lista cada definición con su Host, Source, ruta y descripción, y
después cada archivo rechazado con su motivo. `agent install` sin `--yes` solo
previsualiza: el destino, las carpetas que crearía y qué pasa con un archivo existente.
Con `--yes` refresca primero una Source Git, vuelve a planificar sobre el contenido
nuevo y copia el archivo byte a byte.

- **Archivo nuevo**: se escribe y se registra.
- **Ya existe un archivo idéntico**: se adopta como gestionado sin escribir.
- **Copia sin modificar que Agent Depot instaló antes desde la misma Source**: se
  reemplaza por la versión nueva de la Source con el `--yes` normal; la previsualización
  lo indica.
- **Archivo distinto que Agent Depot no instaló, modificado después, o copia instalada
  desde otra Source**: se rechaza salvo que añadas `--overwrite` junto con `--yes`.

`agent list` muestra cada archivo gestionado con su Host, nombre, destino, estado (`ok`,
`modified` o `missing`) y Source. `agent remove` recibe el Host y el nombre, el destino o
la ruta bajo el directorio de agentes del Host. Solo borra un archivo cuyo contenido
sigue coincidiendo con lo instalado; uno modificado necesita `--overwrite` con `--yes`,
y de uno que ya no existe solo se olvida el registro. Las rutas enlazadas por symlink o
que escapan del directorio se rechazan al instalar y al eliminar. Los registros viven en
`agents.json`, junto a `sources.json`.

## MCP servers

Agent Depot lee los MCP servers que una Source declara en su `.mcp.json` raíz (el
objeto `mcpServers`) y los añade a Claude Code en ámbito de usuario. Nunca edita un
archivo de configuración del Host: la instalación, la eliminación y el estado ejecutan
`claude mcp add-json --scope user`, `claude mcp remove --scope user` y `claude mcp get`.
Codex, OpenCode y Pi no están soportados y el comando explica por qué.

```sh
agent-depot mcp discover <source-id>
agent-depot mcp install <source-id> <name> --host claude --yes
agent-depot mcp status <name> --host claude
agent-depot mcp remove <name> --host claude --yes
```

Cada entrada de `.mcp.json` es una entrada no confiable y se comprueba antes de
ejecutar nada:

- El nombre empieza por una letra o un dígito y usa letras, dígitos, `_`, `.` o `-`,
  con un máximo de 64 caracteres.
- Una entrada `stdio` (el `type` por defecto) solo acepta `command`, `args` y `env`. El
  comando es solo el ejecutable, con sus argumentos en `args`; se rechazan las cadenas
  de shell.
- Una entrada `http` o `sse` solo acepta `url` y `headers`. La URL usa `http` o `https`
  y no lleva credenciales ni query string.
- Cada valor de `env` y `headers` debe ser exactamente una referencia `${NAME}` a una
  variable de entorno. Se rechazan los secretos literales, y las previsualizaciones
  muestran los nombres de las variables, nunca sus valores.

`mcp discover` lista cada servidor aceptado con su transporte, su comando o URL y las
variables que referencia, y cada entrada rechazada con su motivo. `mcp install` y
`mcp remove` siempre muestran la previsualización; sin `--yes` terminan con un error y no
ejecutan nada. La previsualización señala el riesgo: Claude Code arranca el servidor y le
envía lo que le pase el agente. `mcp status` informa `installed` solo cuando
`claude mcp get` muestra el servidor en ámbito de usuario, y `unknown` con el motivo en
otro caso. Agent Depot no guarda registro propio de los MCP servers.

## Profiles

Un Profile lleva tus elecciones portables globales de usuario a otra máquina: elecciones
de descubrimiento de Sources, selecciones de Skills, App recipes y selecciones de
Packages. Nunca transporta estado instalado ni aprobaciones. La exportación y la
importación están disponibles en la línea de comandos y en la vista Profile de la TUI
(consulta el [flujo de Profile](#flujo-de-profile)).

### Exportar un Profile

Exporta las elecciones portables a otra máquina o guárdalas en git:

```sh
agent-depot export > profile.json
agent-depot export --out profile.json
agent-depot export --no-apps --source <source-id> --skill doctor-md-agents
agent-depot export --no-sources --no-skills --app my-tool --app another-tool
agent-depot export --package git:<source-id>::pi:.
```

**Elige qué exportar.** Todo lo portable se selecciona por defecto.

- `--no-sources`, `--no-skills`, `--no-apps` y `--no-packages` excluyen un bloque.
- `--source <id|url>`, `--skill <path|name>`, `--app <name>` y `--package <selection>`,
  que son repetibles, restringen cada bloque de forma independiente.
- Las selecciones desconocidas son errores, y también lo es combinar el filtro de
  inclusión de un bloque con su indicador `--no-*`.

**Salida.** La salida estándar contiene solo JSON; stderr muestra la previsualización y
los motivos de exclusión. `--out` requiere un archivo nuevo, salvo que pases
`--overwrite`, que reemplaza de forma atómica un archivo regular existente. Los
directorios y los enlaces simbólicos nunca se reemplazan, y sobrescribir crea un archivo
nuevo, por lo que no conserva los permisos, el propietario ni los enlaces duros del
original. Una exportación que no selecciona nada no escribe nada (la CLI informa de un
error).

**Qué contiene un Profile.**

- URL de Git canónicas con su inclusión en el descubrimiento.
- Selecciones individuales de Skills con sus políticas de versión, Hosts y métodos de
  usuario registrados.
- Recipes de App completas, incluidas las de otras plataformas.
- Selecciones de Package solo como declaraciones, con su origen Source completo,
  coordenadas de Host y política de versión.
- En un Profile v2, opcionalmente, intención de réplica solo con la identidad de Skills,
  Apps y Packages cuya instalación se confirmó en la máquina de origen. Estas entradas no
  incluyen estado de instalación, recibos, aprobaciones ni rutas locales.

El parser actual lee los Profiles v1 anteriores, y los lectores antiguos que solo
admiten v1 rechazan los v2. La exportación por CLI siempre escribe `included: true`. Las
elecciones de descubrimiento son transitorias, mientras que la TUI puede pasar
elecciones de inclusión explícitas al núcleo de exportación compartido.

La exportación no refresca Sources ni ejecuta comandos del ciclo de vida. Para
determinar la intención de réplica actual, puede ejecutar la sonda existente de versión
de App aprobada e inspeccionar Packages sin escritura. Un estado desconocido no se
considera instalado y la inspección no reconcilia registros. Los recibos de Package
nunca viajan en un Profile.

**Qué excluye la exportación.** Las rutas locales y las credenciales evidentes no son
portables. Agent Depot excluye con sus motivos los elementos no portables o inválidos, y
también los Skills no gestionados y propiedad de Apps, los Skills de proyecto, las
ubicaciones y evidencia de instalación, los recibos de aprobación, el estado de las Apps
instaladas, las actualizaciones pendientes y los recibos y el estado instalado de los
Packages. Las comprobaciones de portabilidad del texto libre de las recipes son
conservadoras. Revisa un Profile antes de compartirlo: Agent Depot no puede detectar
secretos arbitrarios automáticamente.

### Importar un Profile

Primero previsualiza y después confirma la misma selección:

```sh
agent-depot import profile.json
agent-depot import profile.json --yes
agent-depot import profile.json --no-apps --skill doctor-md-agents --yes
```

La importación usa los mismos filtros independientes por bloque y nombre que la
exportación, incluidos `--no-packages` y `--package <selection>`. Informa de cada
entrada como **add** (añadir), **same** (igual, omitida) o **conflict** (conflicto, con la
diferencia mostrada, omitido). Sin `--yes` no se escribe nada. Nunca reemplaza las
elecciones existentes ni los archivos en conflicto. Un Profile producido por una versión
más reciente de Agent Depot genera una advertencia, no un error.

**Orden de las adiciones confirmadas.**

1. Registro de Sources.
2. Skills globales de usuario, mediante las previsualizaciones de instalación
   refrescadas y las comprobaciones de seguridad normales.
3. App recipes.
4. Selecciones de Packages.

Se conservan los Hosts, las políticas de versión y los métodos de usuario registrados.
Incluso sin `--yes`, la previsualización de cada Skill a añadir muestra su Source,
Hosts, política de versión y el argv completo de cada método proporcionado por el
usuario, marcado como que se ejecuta solo tras la confirmación. La previsualización de
instalación normal sigue apareciendo antes de la ejecución. Cada fallo se notifica de
forma independiente y los elementos restantes continúan; cualquier elemento fallido
hace que el comando termine con código distinto de cero.

**Packages.** Una selección de Package es solo una selección. La importación la
reproduce mediante la acción `select` del flujo, que escribe un recibo solo para esa
acción, y su declaración no contiene ningún argv. No autoriza ninguna instalación ni
actualización y no ejecuta ningún comando del Host, así que la importación nunca instala
un Package.

**Apps.** Las recipes, incluidas las de otras plataformas, llegan **sin aprobar** a
`apps/`. La importación nunca instala Apps ni ejecuta comandos de recipes. Revisa y
aprueba las recipes aplicables con `agent-depot app approve <name> --yes` antes de usar
sus comandos de ciclo de vida.

- Una recipe de destino con el mismo nombre bloquea la importación solo cuando su
  plataforma se solapa con la de la recipe entrante. Las plataformas iguales se solapan,
  y una plataforma ausente se solapa con todas las plataformas. Las recipes de
  plataformas disjuntas pueden añadirse ambas.
- Un Profile no puede contener recipes del mismo nombre cuya aplicabilidad de plataforma
  se solape.
- El JSON de recipe inválido usa su nombre y plataforma en bruto para la misma
  comprobación. Los archivos de nombre desconocido se notifican con detalles de
  lectura y análisis, sin bloquear Apps no relacionadas.

**Sources.** La inclusión de una Source en el descubrimiento sigue siendo una elección
transitoria del frontend, no un cambio persistente en una Source existente. Los Skills
llevan su propia identidad de Source, por lo que omitir su bloque de Sources no fuerza el
registro. La previsualización nombra las Sources no registradas que se obtendrán sin
registrarse. Las filas de Sources existentes explican cuándo la inclusión en el
descubrimiento difiere pero no se importa.

## TUI interactiva

```sh
agent-depot tui
agent-depot tui --project <path>
```

La TUI es un front end de [Ink](https://github.com/vadimdemedes/ink) (React para
terminales) sobre las mismas operaciones que la CLI. `--project <path>` la abre sobre
ese directorio de proyecto.

**Requisitos y pantalla.**

- Necesita Node.js >= 24 y un terminal interactivo; en caso contrario, `tui` falla con
  un error.
- Usa la pantalla alternativa del terminal y vuelve a la pantalla anterior al salir. Se
  adapta al redimensionado del terminal.
- El encabezado con bordes muestra la versión del paquete en ejecución y las cinco
  vistas numeradas.

**Navegación.**

- Cambia de vista con `1`-`5` o Tab/Shift+Tab. Sal con `q` (no mientras haya un aviso
  abierto).
- Las listas se desplazan cuando superan la altura del terminal. En Sources, Catalog,
  Installations y Updates, `j`/`k` o las flechas mueven una fila, y `PageUp` y
  `PageDown` avanzan una página visible.
- En Catalog e Installations, los pasos de una acción se muestran sin la lista, que
  vuelve al terminar o al pulsar `Esc`. Un resultado que no cabe indica cuántas filas se
  omiten.
- La paleta Xeo distingue roles y estados; las confirmaciones con `y` se muestran en
  negrita y verde.
- Usa un terminal de al menos 40 columnas para revisar las notas de exportación de
  Profile. Con 24 columnas, se recortan la pestaña del encabezado y el título de la nota.

**Comportamiento del Catalog.**

- Cuando alguna Source de Git tiene [categoría](#categorías-de-sources), el Catalog de
  todas las Sources empieza por las categorías, con `Uncategorized` al final, cada una
  con su número de Sources; abre una para ver sus repositorios. La Source integrada queda
  en `Uncategorized` y las Apps siguen al final. El Catalog de una sola Source no muestra
  categorías hasta que `s` lo amplía. En la fila de una categoría, `space`, `a` e `i` (sin
  nada marcado) dicen dónde pulsarlas. La categoría se elige en Sources o con
  `source category`, no aquí. Si el archivo de categorías no se puede leer, el Catalog
  avisa y lista las Sources sin categorías.
- Bajo cada repositorio, el Catalog agrupa sus Packages, Skills, agentes y
  servidores MCP. Los agentes y servidores MCP son los que ofrecen los comandos
  `agent discover` y `mcp discover`, más los que trae un Package instalable; los
  ficheros de otras carpetas y los rechazados no se listan. Una etiqueta y una línea
  bajo la lista nombran el Package que trae una fila, y ese miembro solo se instala
  con él. Un nombre ofrecido suelto y también por un Package es una sola fila. Un
  agente de Codex u OpenCode nunca se fusiona con el agente de un Package. No se
  muestran comandos, URL, argumentos ni valores de variables, y abrir el Catalog no
  ejecuta ningún comando de un Host.
- `i` instala un agente suelto, o añade a Claude Code un servidor MCP suelto. Un agente
  instalado deja el Catalog y lo gestiona la vista Agents (`6`); uno cuyo archivo falta
  sigue listado. Un servidor MCP sigue listado, porque conocer su estado requiere un
  comando del Host.
- Los grupos del Catalog muestran nombres de repositorio en lugar de ID de Git opacos.
  Catalog e Installations empiezan con todos los grupos contraídos. Usa Enter o la
  flecha derecha para abrir un grupo. Un filtro del Catalog expande automáticamente las
  Sources que coinciden y solo lista los Packages cuyo nombre coincide.
- El Catalog informa de las Sources no disponibles una por una y mantiene navegables las
  demás Sources. Para crear una copia ausente, ve a Sources (`1`) y refresca con `r`.
  Abrir el Catalog nunca refresca una Source. Solo usa la red cuando una copia existe
  pero le falta la ref o un manifiesto que tiene que leer.

### Vistas

| Vista | Propósito |
| --- | --- |
| 1 Sources | Sources de Git (sus skills y Packages) y App recipes del usuario en una sola lista, con tipos `skills`/`app` y acciones contextuales. |
| 2 Catalog | Skills y Packages disponibles, los servidores MCP y los agentes aún sin instalar de cada Source, además de App recipes aplicables y aprobadas cuya ausencia se ha verificado. La instalación de una App tiene una previsualización y confirmación separadas. Las recipes inválidas o sin aprobar permanecen en Sources; un estado de App desconocido nunca se trata como ausencia. Los Packages que el Host confirma como instalados se ocultan; los seleccionados o con estado desconocido siguen visibles. Los Skills propiedad de Packages conservan su comportamiento actual. |
| 3 Installations | Apps cuya instalación está confirmada, instalaciones de Skills gestionadas (globales de usuario y de proyecto), selecciones de Packages con pertenencia al Host y evidencia de versión mostradas por separado, y Skills globales de usuario no gestionados. Un registro de instalación de App permanece visible aunque caduque la aprobación de la recipe, pero sus acciones siguen exigiendo aprobación vigente. |
| 4 Updates | Skills gestionados en el ámbito de proyecto y global de usuario, además de Apps y Packages globales de usuario instalados con una versión más reciente disponible. Las Apps desconocidas o no verificadas no se tratan como instaladas. |
| 5 Profile | Exporta o importa elecciones portables globales de usuario. Consulta el [flujo de Profile](#flujo-de-profile) para ver la lista completa y los pasos del selector de archivos. |
| 6 Agents | Las Agent definitions que ofrece cada Source registrada y las gestionadas. No tiene pestaña en la cabecera, para que la cabecera de 80 columnas quepa en una fila; pulsa `6` para abrirla. |

Teclas por vista (los avisos también aceptan `Esc` para cancelar y `y`/`n` para
confirmar):

| Vista | Teclas |
| --- | --- |
| Sources | `j`/`k` recorren Sources de Git y App recipes. `Enter` abre el Catalog para una Source de Git o previsualiza/aprueba una App recipe. Aprobarla no instala la App. `n` añade una Source de Git o guía la creación de recipes; `r` refresca Sources o recarga el estado de las recipes; `d` elimina. `space`/`a` solo marcan Sources de Git. Cuando alguna Source listada tiene [categoría](#categorías-de-sources), las Sources de Git aparecen bajo encabezados de categoría, con `Uncategorized` al final. `c` abre un selector para las Sources de Git marcadas, o la resaltada: muestra el repositorio y los nombres de sus Skills (o los nombres de las Sources, si son varias), y después las categorías, `New category…` y `No category`; `j`/`k`, las flechas y `PageUp`/`PageDown` se mueven, `Enter` aplica al momento y `Esc` sale sin cambios. El selector también se abre cuando `n` añade una Source de Git nueva; `Esc` lo omite. Renombrar y eliminar categorías sigue en la CLI. Las previsualizaciones de refresco muestran todas las Sources seleccionadas; revisa cada fila física antes de `y`. `n` cancela. |
| Catalog | `Enter`/flechas expanden y contraen, `space` marca el Skill suelto resaltado, `a` marca o desmarca los Skills sueltos visibles de su Source, e `i` inicia la instalación de los Skills marcados o del Skill, Package o App aprobada con ausencia verificada que esté resaltado. Un Package abre el mismo panel paginado que en Installations; confirma la instalación de una App por separado con `y`. Una instalación en colisión pide `s` omitir, `o` sobrescribir o `r` instalar con otro nombre antes de escribir nada; `r` comprueba el nombre y previsualiza la instalación con alias, y solo se aplica a ese Skill. En la fila de un agente o servidor MCP suelto, `i` instala solo esa fila, nunca los Skills marcados: refresca la Source, muestra la previsualización de `agent install` o `mcp install` y solo con `y` escribe el archivo del agente o ejecuta el comando `claude mcp`; `n` o `Esc` cancelan. Un archivo de agente distinto que ya exista solo se reemplaza tras la pregunta de sobrescritura. En una fila que solo traen Packages, `i` nombra el Package con el que se instala; `space` y `a` solo marcan Skills. `/` filtra por nombre (y por descripción en Skills y agentes sueltos) y `s` amplía la vista de una Source a todas las Sources. Las marcas de otras Sources se conservan; los Skills ocultos por el filtro no se instalan. |
| Installations | `Enter`/flechas expanden y contraen. En filas globales de usuario, `u` inicia la desinstalación de una App o de un Skill gestionado, o elimina un Skill no gestionado; los Skills de proyecto no se pueden eliminar. `h` o `i` añade Hosts a una instalación de Skill global de usuario, y `A` o `Enter` adopta un Skill no gestionado. `space` marca una hoja y `a` marca todas las hojas visibles; las acciones por lotes omiten las instalaciones de proyecto con un motivo. En una fila de App, `u` previsualiza la desinstalación y `h` selecciona setup/teardown; las recipes modificadas deben aprobarse de nuevo antes de ejecutar comandos. En una fila de Package, `i` previsualiza el plan de instalación congelado y lo ejecuta, aprobando antes el recibo si falta; `Enter` solo aprueba la declaración de instalación, `U` actualiza, `u` desinstala y `f` olvida el registro de selección. Cada una abre su propio panel, que se pagina cuando es más alto que el terminal: las flechas o PageUp/PageDown avanzan una página visible, `j`/`k` una fila, y `Review N of M` con la ventana de filas indica dónde estás. `y` y `n` responden desde cualquier página. Las filas de Package no se pueden marcar para acciones por lotes. |
| Updates | Las actualizaciones se agrupan por Source, con Packages y Skills bajo cada Source y las Apps al final; cada grupo empieza contraído. `→`/`←` y `Enter` expanden y contraen un grupo, y `←` sobre una fila selecciona su grupo. `space` marca una actualización, o todas las actualizaciones disponibles del grupo resaltado, aunque esté contraído. `a` marca todas las actualizaciones disponibles, y `t`/`p`/`g` selecciona todo, el ámbito de proyecto o el global de usuario. `u` previsualiza las filas marcadas desde cualquier lugar, y `Enter` sobre una fila de actualización también; ninguna aplica actualizaciones. `r` vuelve a comprobar, y `Enter` o `→`/`←` sobre la línea "cannot be checked" la pliegan o despliegan. En una previsualización, las flechas o PageUp/PageDown avanzan una página visible y `j`/`k` una fila. Revisa todas las filas antes de `y`; `n` cancela. Las filas desconocidas son informativas. Packages y Apps son solo globales de usuario; los Packages necesitan aprobación de acción antes de ejecutar una actualización. |
| Profile | Pulsa `e` para exportar o `i` para importar. Consulta el [flujo de Profile](#flujo-de-profile) para ver la navegación, la selección, las previsualizaciones y las cancelaciones. |
| Agents | `j`/`k` mueven. `i` o `Enter` sobre una definición ofrecida refresca su Source y previsualiza la instalación; `u` sobre una instalada previsualiza su eliminación. `y` confirma lo que muestra la previsualización, incluida una sobrescritura o la eliminación de un archivo modificado que indique; `n` cancela. `r` recarga. |

### Flujo de Profile

La vista Profile transfiere elecciones portables globales de usuario. No
transfiere instalaciones ni aprobaciones. Exportación e importación empiezan en
la raíz del proyecto, salvo que la aplicación indique otro directorio inicial.

#### Exportar

1. Pulsa `e` en la vista Profile para crear y abrir la lista de exportación.
   El grupo **Sources**, contraído al inicio, contiene grupos anidados para
   Sources, Skills, Apps y Packages; las filas de recursos muestran la identidad
   de su Source. **Installed replicas** y **Export notes**
   son grupos separados. Pulsa `Enter` o las flechas para expandir o contraer un
   grupo. `Enter` sobre una nota de exportación muestra sus detalles; nunca
   inicia la exportación.
2. Usa `j`/`k` o las flechas para moverte, `space` para alternar una fila
   seleccionable y `a` para seleccionar todo o borrar la selección. Los
   elementos excluidos y las filas informativas no se pueden seleccionar.
   Pulsa `e` en cualquier fila para exportar toda la selección marcada. Si no hay ningún recurso
   portable seleccionado, no se escribe nada. Pulsa `Esc` para salir de la
   lista.
3. Elige una carpeta de destino. Muévete con `j`/`k` o las flechas; pulsa
   `Enter` para abrir una carpeta o selecciona **Use this folder** para elegir
   la carpeta actual. Usa Izquierda o Retroceso para subir a la carpeta
   superior. Pulsa `p` para mostrar la ruta completa, que se desplaza con `j`/`k` o
   `PageUp`/`PageDown` si es más alta que el terminal, y otra vez `p` para volver
   al listado. En un terminal bajo, el selector acorta la ruta y las indicaciones
   de teclas a una línea cada una para que la lista de carpetas siga visible.
   `Esc` vuelve a la lista de exportación.
4. Edita el nombre del archivo. El valor predeterminado es
   `agent-depot-profile.json`. `Ctrl+U` borra el nombre y se añade `.json` si
   falta una extensión. El editor muestra la carpeta, el nombre y el destino; en un terminal bajo, una
   carpeta o un destino largos conservan su final tras un `…` (la confirmación del
   paso siguiente muestra el destino completo). Pulsa `Enter` para revisarla. Si la ruta ya existe, incluido un enlace simbólico,
   aparece un error en línea y puedes elegir otro nombre; la exportación nunca
   sobrescribe. `Esc` vuelve al selector de carpetas.
5. Revisa la previsualización de exportación, incluidas las exclusiones y
   advertencias. Usa `j`/`k` para avanzar una fila y las flechas o
   `PageUp`/`PageDown` para avanzar una página visible. Pulsa `y` para escribir
   el archivo nuevo. Pulsa `n` o `Esc` para cancelar y volver al editor del
   nombre. Los resultados muestran la ruta final.

#### Importar

1. Pulsa `i` en la vista Profile para abrir el selector de archivos. Al
   principio muestra archivos `.json` y carpetas. Pulsa `f` para mostrar todos
   los archivos y otra vez `f` para filtrar de nuevo por `.json`. Navega con
   `j`/`k` o las flechas; pulsa `Enter` para abrir una carpeta o seleccionar un
   archivo, e Izquierda o Retroceso para subir a la carpeta superior. Pulsa `p`
   para mostrar la ruta completa (se desplaza con `j`/`k` o `PageUp`/`PageDown`
   si es larga) y otra vez `p` para volver. `Esc` vuelve a la vista Profile.
2. El archivo seleccionado se analiza y previsualiza. Si no es válido o no se puede
   leer, aparece un error en línea y el selector permanece abierto para elegir otro
   archivo. La lista de importación está agrupada: las adiciones por Source (las App
   recipes en su propio grupo), después las entradas **Unchanged** (contraídas,
   omitidas) y los **Conflicts** (omitidos, cada uno con un motivo de una línea). Cada
   fila indica qué hace la importación, y solo se pueden seleccionar las adiciones. Usa
   `space` para alternar una fila, `a` para seleccionar todas las adiciones o borrar la
   selección, y `Enter` para previsualizar las adiciones seleccionadas. Pulsa `Esc` para
   volver a la vista Profile.
3. Revisa la previsualización exacta de importación. Usa `j`/`k` para avanzar
   una fila y las flechas o `PageUp`/`PageDown` para una página visible. Pulsa
   `y` para aplicar las adiciones seleccionadas, o `n`/`Esc` para cancelar y
   volver a la lista de importación. Se informa del resultado de cada elemento;
   un fallo no detiene las demás adiciones.

Las recipes importadas siguen sin aprobarse. La importación no instala Apps ni
Packages ni ejecuta comandos del Host. Las réplicas solo describen identidades
en la máquina de origen; no transfieren aprobaciones ni estado de instalación.

### Previsualizaciones

Las demás previsualizaciones desplazables de la TUI muestran todas las declaraciones y los términos de ejecución. Usa `j`/`k` para avanzar una fila o las flechas y `PageUp`/`PageDown` para avanzar una página visible. Las previsualizaciones de Apps, recipes, actualización de Sources y Updates solo aceptan `y` después de mostrar cada fila física; si cambias el tamaño del terminal, revisa las filas que aún no se han mostrado. Los paneles de Packages y las confirmaciones de Profile muestran la misma ventana de filas y aceptan `y`/`n` desde cualquier página.


### Modelo de seguridad en la TUI

- No se escribe nada antes de una previsualización y un `y` explícito. Exponer un
  skill a un Host adicional necesita una segunda confirmación, separada, como
  `--confirm-additional-host`.
- Un Skill que colisiona con contenido existente distinto no se escribe con `y`: la
  previsualización muestra la colisión y el plan de sobrescritura, con cada ruta
  reemplazada, su copia `.agent-depot-backup-*` y la acción sobre el enlace, o el
  rechazo indicado para un destino inseguro o para una ruta que ya pertenece a otro
  Skill gestionado. Después pulsas `s` para omitir ese Skill sin cambiar nada u `o`
  para sobrescribirlo tal como se previsualizó. Un lote pregunta una vez por cada Skill
  en colisión e instala los demás como siempre; una colisión rechazada solo ofrece `s`,
  y una sobrescritura nunca reemplaza lo que el mismo lote acaba de adoptar para otro
  Skill.
- Una instalación refresca su Source Git antes de la previsualización, de modo que el
  contenido que confirmas es el contenido que se aplica. La vista Updates refresca
  las Sources Git en uso cuando entras en ella y con `r`.
- Una acción de Package previsualiza la declaración congelada y los comandos exactos
  del Host. Si falta el recibo de la acción, el primer `y` lo aprueba y un segundo `y`
  ejecuta el comando del Host; una acción ya aprobada se ejecuta con el primer `y`.
  `n` o `Esc` en cualquiera de las dos puertas cancela sin aprobar ni ejecutar nada.
  Listar y recargar Packages nunca ejecuta un comando del Host.
- La Source integrada es fija: se muestra como una fila no seleccionable y no puede
  refrescarse ni eliminarse.
- La eliminación es solo global de usuario. Las instalaciones de proyecto se listan,
  pero la desinstalación de proyecto no está admitida (`u` sobre una fila de proyecto
  muestra un mensaje).
- Los skills no gestionados se eliminan solo desde las rutas listadas en la
  previsualización. Un enlace simbólico se elimina como enlace; su destino nunca se
  toca.
- Las instalaciones y eliminaciones por lotes se aplican elemento a elemento; un
  fallo no detiene a los demás y cada elemento informa de su propio resultado.

## Panel de agentes de Pi

Agent Depot también incluye una extensión de Pi con el panel `/agents`. Muestra estado, actividad y consumo medido desde un proveedor conectado, con los agentes en ejecución primero y los más nuevos antes que los antiguos. Es un Package, no un Skill ni una App. Instalarlo junto a pstack requiere el adaptador coordinado de snapshots para evitar dos comandos `/agents`; sin proveedor, informa de que no hay datos disponibles. Consulta los [detalles de instalación y del proveedor](docs/pi-agents-panel.md).

## Configuración y caché

Agent Depot guarda el catálogo de Sources y los registros de instalación globales de
usuario juntos en un único archivo de estado:

| Plataforma | `sources.json` |
| --- | --- |
| Linux y otras plataformas Unix | `$XDG_STATE_HOME/agent-depot/sources.json`, o `~/.local/state/agent-depot/sources.json` cuando `XDG_STATE_HOME` no está definida. |
| Windows | `%APPDATA%/Agent Depot/sources.json` (con respaldo en el directorio `AppData/Roaming` del usuario). |

Las copias Git se almacenan en caché por separado del catálogo:

| Plataforma | Caché Git |
| --- | --- |
| Linux y otras plataformas Unix | `$XDG_CACHE_HOME/agent-depot/git-sources`, o `~/.cache/agent-depot/git-sources`. |
| Windows | `%LOCALAPPDATA%/Agent Depot/git-sources`. |

Las App recipes viven en un directorio `apps/` junto a `sources.json`, con sus
aprobaciones y registros en directorios hermanos; consulta [Apps](#apps). Las
selecciones de Packages (`packages.json`) y las Agent definitions gestionadas
(`agents.json`) se registran en el mismo directorio.
Las categorías de Sources se guardan en `source-categories.json`, también a su lado.

## Recuperación y doctor

`agent-depot doctor` diagnostica las averías habituales. Es de solo lectura salvo que
pidas reparar:

```sh
agent-depot doctor
agent-depot doctor --json
agent-depot doctor --fix
```

**Qué comprueba.**

- La instalación global de npm: falta del acceso `agent-depot`, directorios temporales
  que deja una instalación interrumpida y varias copias en el PATH.
- Los archivos de estado de Sources y Packages, el de categorías de Sources y las cachés
  de Sources.
- Los enlaces de Skills rotos en `~/.agents/skills` y `~/.claude/skills`.
- Las recipes de Apps inválidas.
- La ausencia de los CLI de Pi o Claude.

Doctor solo lee archivos locales. No usa la red, no refresca Sources y no ejecuta
ningún CLI de Host.

**Qué informa.** Cada hallazgo es un `error` o un `warning` con la siguiente acción,
agrupado por área. `--json` imprime
`{ "ok", "findings": [{ "area", "id", "severity", "message", "action" }] }`. El código de
salida es 1 si algún hallazgo es un error y 0 en caso contrario.

### Reparar con `doctor --fix`

`agent-depot doctor --fix` muestra las reparaciones que puede hacer y no cambia nada
hasta que lo repitas con `--yes`.

Cada reparación elimina una ruta:

- un bloqueo obsoleto del estado de Sources, de sus categorías o de Packages;
- un clon interrumpido en la caché de Sources;
- una copia de Source corrupta (el siguiente `source refresh` la descarga de nuevo);
- un enlace de Skill roto en `~/.agents/skills` o `~/.claude/skills`;
- un directorio temporal de npm.

Doctor vuelve a comprobar cada eliminación justo antes de ejecutarla. La ruta debe seguir
dentro del directorio donde se hizo el hallazgo, sin enlaces en el camino y del mismo
tipo que en la previsualización. En caso contrario, se rechaza la eliminación. Los
enlaces se desvinculan, nunca se siguen. Estas comprobaciones ocurren dentro de una misma
ejecución, y `doctor` no detecta un proceso `agent-depot` concurrente, así que detén los
demás procesos `agent-depot` antes de confirmar.

Doctor no repara estos hallazgos, y cada uno conserva su acción manual: archivos de
estado inválidos, recipes de Apps inválidas, un acceso ausente, varias copias en el PATH
y CLI de Hosts ausentes. Tras reparar, vuelve a diagnosticar y lista lo que queda.

### Cuando falta el comando `agent-depot`

Si falta el comando global `agent-depot`, no puedes ejecutarlo, así que repara desde
fuera:

```sh
npx @iseoane/agent-depot@latest doctor --fix
npm install --global @iseoane/agent-depot@latest
```

Para un reemplazo de Skill interrumpido, consulta los pasos de recuperación en
[Sobrescribir con copia de seguridad](#sobrescribir-con-copia-de-seguridad).

## Limitaciones

- Los Packages solo admiten los Hosts Pi y Claude Code en V1. El empaquetado de Codex y
  OpenCode, los paquetes de Pi procedentes de npm, los Packages de ámbito de proyecto y
  los marketplace de Claude externos quedan aplazados. Agent Depot rechaza una selección
  de Claude de versión fija. Consulta [Packages](#packages).
- Las Agent definitions y los MCP servers son solo globales de usuario. Los MCP servers
  solo admiten Claude Code y las Agent definitions no admiten Pi. Los Profiles no
  transportan ninguno de los dos. Consulta [Agent definitions](#agent-definitions) y
  [MCP servers](#mcp-servers).
- La eliminación de Skills y la desinstalación solo admiten instalaciones globales de
  usuario. Agent Depot puede listar y actualizar instalaciones de proyecto, pero no
  eliminarlas.
- Las Sources deben ser URL de repositorios Git que usen `git:`, `http:`, `https:` o
  `ssh:`, y un refresco confirmado necesita acceso a la red, igual que la primera
  descarga de los archivos de un Skill. Consulta [Sources](#sources).
- Un archivo de Skill puede pesar como máximo 16 MiB y un árbol de Skill 32 MiB. Agent
  Depot rechaza una Skill con un archivo mayor e indica el archivo, su tamaño y el
  límite, y rechaza un árbol mayor indicando su tamaño total y el límite. Agent Depot
  lee los tamaños del listado de Git antes de leer ningún contenido, así que esto vale
  para cualquier tamaño de archivo. Una Skill que no se puede leer aparece en
  "cannot be checked".
- Agent Depot no puede previsualizar ni revertir los efectos de los comandos delegados
  (métodos de Skill, App recipes y comandos de Host de Packages).

## Desarrollo

Desde un checkout de código fuente, compila y ejecuta la CLI directamente:

```sh
pnpm install
pnpm build
node dist/src/cli.js --version
pnpm test:skills
```

`pnpm test:skills` ejecuta los tests de la biblioteca estándar de Python ubicados en
`tests/skills/`. Inicia un proceso Python separado para cada Skill incluido y define
`PYTHONDONTWRITEBYTECODE=1`, por lo que los tests no crean archivos de bytecode en los
directorios de los Skills.

### Análisis estático

[Fallow](https://docs.fallow.tools) 3.30.0 se ejecuta mediante `npx --yes fallow@3.30.0`
(fijado, sin instalar ninguna dependencia) y lee `.fallowrc.json`, que define los
puntos de entrada y los límites de las capas de módulos (`cli` -> `tui` -> `application`
-> `core` -> `infrastructure`; las importaciones solo pueden apuntar hacia abajo, y
`cli` también puede usar directamente las capas inferiores). `scripts/**` forma una
zona aislada `tooling`. Todo archivo fuente debe pertenecer a una zona; los módulos
de App y Profile están en `application`, excepto `atomic-file.ts`, que está en
`infrastructure`.

- `pnpm audit:dead-code`: archivos, exportaciones y dependencias sin usar, además de
  violaciones de límites. Debe salir limpio.
- `pnpm audit:dupes`: duplicación de código (umbral del 6%).
- `pnpm audit:health`: complejidad y puntuaciones CRAP usando cobertura real; falla
  cuando la puntuación de salud cae por debajo de 85.
- `pnpm audit:all`: ejecuta las tres comprobaciones en orden.
- `pnpm test:coverage`: ejecuta los tests con la cobertura V8 integrada
  (`NODE_V8_COVERAGE`, source maps) en `coverage/v8`, que Fallow lee.
  Recompila `dist/` con source maps; no se necesitan dependencias adicionales.
