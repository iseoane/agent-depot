# I0039 J001 — Investigación: comandos extra en las recetas de Apps

## 0. Contrato del trabajo

| Campo | Valor |
|---|---|
| Brief | `.isswf/initiatives/I0039/jobs/J001/brief-r1.md` (leído completo) |
| Checkpoint de documentos | `275ad60e0fad165883d338f62bf11db69e3eaff4` |
| Base de código objetivo asignada | `275ad60e0fad165883d338f62bf11db69e3eaff4` |
| Base declarada en el brief | `746a1db864c8e0d5d2d95337cdb99cf5ffe6e873` (**difiere**, ver §1) |
| Autorización | `.isswf/initiatives/I0039/plan.md` §Decisions: «Operator 2026-12-08: grants all jobs, integration and the patch release». No puedo dar SHA del fichero (herramientas Git no ligadas en este dispatch) |
| Ruta de retorno | Solo hallazgos (informe como respuesta final); **no** se asignó artifact escribible |
| Modelo / esfuerzo | Desconocido (no expuesto en este dispatch) |
| Estado | `complete` (con dos limitaciones declaradas en §1) |
| Ficheros escritos | **Ninguno**. Solo lecturas |

**Memory and index:** Engram y Codegraph **no disponibles** en este dispatch (no hay herramienta expuesta); no se ha creado ni reindexado nada. Las herramientas Git de evidencia (`isswf_git_identity`/`diff`/`content`) devolvieron `Identity evidence unavailable: trusted Pi launch binding is missing`, así que **no hubo verificación Git**; todas las lecturas son lecturas del árbol de trabajo. Tampoco se ejecutó ningún comando (no hay shell en este dispatch), por lo que **no hay checks ejecutados**: todo lo que sigue es lectura de código, no resultado de test.

## 1. Limitaciones observadas (hay que declararlas)

- **Base del brief ≠ base asignada.** El brief dice `746a1db…`; el checkpoint y la base objetivo asignada son `275ad60…`; `refs/heads/main` leído en `.git/refs/heads/main` es exactamente `275ad60e0fad165883d338f62bf11db69e3eaff4`. He re-anclado **todos** los hallazgos en `275ad60…` (la base asignada). Sin `git diff` no puedo enumerar qué cambió entre ambas revisiones ni afirmar que el brief siga vigente byte a byte.
- **No puedo probar que el árbol de trabajo esté limpio** (sin Git ni diff). Si un writer ha tocado el checkout, los rangos de línea podrían no coincidir con `275ad60`.
- Las cifras de línea son **pistas de navegación**; el worker debe reabrir en su propia base antes de editar (ver §8).

## 2. Conclusión (resumen ejecutivo)

El formato actual modela **un único paso por acción** (`install`, `update`, `uninstall`, `setup.<host>`, `teardown.<host>`), donde cada paso es `{argv}` y/o `{manual}`, y `manual` nunca se ejecuta (`src/app-recipes.ts:10-13`, `:53-62`). No existe forma de declarar una **secuencia** de comandos; la propia skill de recetas documenta ese hueco y lo resuelve hoy con texto `manual` (`.…/SKILL.md:35`).

El diseño más pequeño es **añadir un campo opcional `then` dentro del propio paso**, con una lista ordenada de comandos argv:

```json
"install": {
  "argv": ["npm", "install", "-g", "example-tool"],
  "then": [
    { "argv": ["example-tool", "completion", "install", "--yes"] }
  ]
}
```

Se implementa tocando **dos definiciones de validación** (`step()` y `step` del esquema), un punto de preview compartido (`app-flow.ts:170-195`), el plan/ejecución (`app-flow.ts:392-402`, `:417-426`, `:458-494`) y tres superficies de render (CLI `showPlan`, TUI `appPlanLines`, preview de Updates). Semántica de fallo recomendada: **el paso es una unidad**; si un comando extra falla, se para la secuencia, **no se ejecuta `version` y no se escribe tracking** (la App puede haber quedado instalada, pero no se registra), con razón que nombra el subcomando. Esto es exactamente lo que ya hace el flujo de Packages con varios comandos (`src/package-flow.ts:536-583`) y lo que hoy ocurre si falla el `argv` de install (`src/app-flow.ts:458-494`).

Compatibilidad: receta sin `then` → sin cambio alguno; receta con `then` en una versión anterior → **falla con error explícito** (`install.then: unsupported recipe field`, `src/app-recipes.ts:34-41`), nunca se ignora en silencio. Recibos de aprobación (hash del contenido) no necesitan migración.

Tamaño total: **1 job de implementación (S/M) + 1 job de documentación y patch release (S)**, con un job opcional de e2e.

---

## 3. Hallazgos con evidencia

### 3.1 Cómo se modelan hoy los pasos por plataforma

**Hecho observado.** `AppStep` es `argv?` y `manual?`; `AppRecipe` exige `install`, `update`, `uninstall`, `version` y permite `platform`, `homepage`, `latest`, `setup`, `teardown`, `skills` (`src/app-recipes.ts:10-32`).

**Hecho observado.** La plataforma **no** se modela dentro de los pasos: un `platform` opcional en la receta (`"linux" | "windows" | "darwin"`, `src/app-recipes.ts:22`, validado en `:117-121`) selecciona el **fichero** completo; `load()` marca `applicable` comparando `platform === undefined || recipe.platform === currentPlatform`, con `win32 → windows` (`src/app-flow.ts:116-133`). Varias recetas por plataforma conviven con el mismo `name`; dos recetas **aplicables** con el mismo nombre son error (`rejectDuplicates`, `src/app-flow.ts:135-150`).

**Hecho observado.** Lectura y validación completas: `parseAppRecipe` (`src/app-recipes.ts:112-150`), `step()` (`:53-62`), `version()` (`:64-87`, exige regex con exactamente un grupo de captura), `hosts()` (`:89-93`, solo `PROJECT_HOSTS`, campos desconocidos rechazados). Los argv pasan por las reglas de user-method (`parsePortableInstallationMethod`, `src/project-manifest.ts:197-230` y `ARGV_RULES` en `:235-249`): sin intérprete de shell, sin sintaxis de shell, sin credenciales, sin `.bat/.cmd/.ps1`.

**Hecho observado.** Espejo del formato para `agent-depot app schema`: `src/app-schema.ts:9-13` (step), `:25-46` (receta), `required` en `:28`, `additionalProperties: false` en todos los niveles. El test `tests/app-recipes.test.ts:94-124` exige que **parser y esquema coincidan** (incluye un assert de claves exactas `["argv","manual"]` por paso).

**Inferencia (alta confianza).** Añadir `then` es un cambio **aditivo localizado**: un campo más en `step()` y otro en `step` del esquema; el allowlist de nivel receta (`src/app-recipes.ts:113-116`) **no** cambia.

### 3.2 Dónde se muestran hoy los comandos (y dónde tendrían que mostrarse los extra)

**Hecho observado.** Hay **cuatro** superficies de preview:

1. **Preview de aprobación de receta** — `apps.preview()` enumera hoy `install`, `update`, `uninstall`, `version`, `latest`, `setup.<host>`, `teardown.<host>` y resuelve el ejecutable de cada argv (`src/app-flow.ts:170-195`). CLI lo imprime (`src/app-cli.ts:52-65`); TUI lo pinta con un bloque por paso (`appRecipePreviewLines`, `src/tui/app-actions.tsx:109-124`) usando `stepBlockLines` (`src/tui/preview-render.ts:99-124`).
2. **Preview de ciclo de vida** — `planStep()` congela el paso con `executable`, `warning`, `cwd: home`, `environment` (`src/app-flow.ts:392-402`). CLI imprime **una línea** (`showPlan`, `src/app-cli.ts:145-150`); TUI pinta **un bloque** (`appPlanLines`, `src/tui/app-actions.tsx:93-107`).
3. **Preview del lote de Updates** — `appPreviewItem()` produce filas `command`/`field`/`warning` para el plan de App (`src/tui/updates.ts:388-405`), con `planLifecycle` por fila (`:476`).
4. **`app validate`** — reutiliza el preview de aprobación (`src/app-cli.ts:31-65`).

**Inferencia (alta confianza).** Un `then` que no se enumere en (1) rompería el contrato de ADR 0007 («Approval previews every argv») y el de `SPEC.md:49`. Que no se enumere en (2), (3) rompería «Every step is previewed» (`.scratch/apps/spec.md:59`) y la garantía de confirmación del TUI.

### 3.3 Cómo se confirma

**Hecho observado.**

- **Aprobación de receta** ligada al **hash del contenido** + ruta canónica: `approve()` escribe recibo; `approvalStatus()` compara `receipt.hash === entry.hash` y el fichero canónico actual (`src/app-flow.ts:112-114`, `:201-235`). CLI: solo `app approve <name> --yes` (`src/app-cli.ts:59-65`). TUI: `y` **solo si se ha mostrado hasta el final** (`src/tui/app-actions.tsx:264`).
- **Confirmación por ejecución**: CLI imprime el plan y **exige `--yes`**, si no lanza (`src/app-cli.ts:128-132`); TUI pasa por `app-confirm`/`app-manual` y ejecuta con `executeLifecycle(plan, true)` (`src/tui/app-actions.tsx:203-229`). `executeLifecycle` **vuelve a comprobar** el plan antes de correr (`recheckPlan`, `src/app-flow.ts:417-426`) y rechaza si cambió.
- **Alternativa manual**: `--manual-done --yes` atesta sin reejecutar argv (`src/app-flow.ts:521-553`, `src/app-cli.ts:113-116`).

**Inferencia (alta confianza).** Con `then`, `recheckPlan` **debe** comparar la lista completa (número, orden, argv y ejecutable de cada extra). Hoy solo compara `argv` del paso principal, ejecutable, warning, manual, hash, cwd y entorno (`src/app-flow.ts:419-425`); hay precedente exacto de comparación de secuencia en Packages (`planDifference`, `src/package-flow.ts:728-738`).

### 3.4 Qué pasa hoy si algo falla (¿queda instalada la App?)

**Hecho observado (orden real):** `executeLifecycle` → (a) recheck; (b) sin `argv` ⇒ `manualFallback`; (c) warning WSL ⇒ `manualFallback`; (d) ejecutable no resuelto ⇒ `manualFallback`; (e) `runner(...)`; (f) spawn falla con ENOENT/EACCES/… ⇒ `manualFallback`; (g) otra excepción ⇒ se propaga; (h) `exit ≠ 0 || signal || outputTooLarge` ⇒ `{status:"failed"}` **sin** llamar a `recordOutcome`; (i) si todo ok ⇒ `recordOutcome` (`src/app-flow.ts:458-494`).

`recordOutcome` **solo entonces** ejecuta el comando `version` y, si confirma, escribe el registro en `app-installations/`; si no confirma devuelve `failed` con `Version did not confirm installation (<status>); tracking unchanged` (`src/app-flow.ts:428-456`, escritura en `:328-332`, `:352-356`).

**Consecuencia (hecho observado):** hoy, un fallo del comando `install` (o un `version` que no confirma) deja la App **sin tracking** y el CLI devuelve código 1 (`src/app-cli.ts:151-162`). La App puede estar realmente instalada: `Installations` la mostraría como `installed` porque el `inspect()` hace sonda viva cuando no hay registro (`src/tui/installations.ts:176-188`, `src/app-flow.ts:239-282`), pero **el registro no existe** (recuperación: reejecutar `app install <name> --yes`). Ya hoy no hay rollback: ADR 0007 asume que los artefactos son de la App.

**Precedente exacto para secuencias:** `src/package-flow.ts:536-583` ejecuta los comandos en orden y, ante el primer fallo (o ejecutable ausente/bloqueado), **retorna antes** de `recordOutcome`; el estado del host solo se relee después de que **todos** hayan ido bien (`:583-585`).

### 3.5 ¿Aplican a update y a remove?

**Hecho observado.** Las tres acciones son el mismo tipo `AppStep` y el mismo camino de plan/ejecución: `action: "install" | "update" | "uninstall" | "setup" | "teardown"` (`src/app-flow.ts:61-71`), `planStep` toma `recipe[action]` y `executeLifecycle` es genérico (`:392-402`, `:458-494`). Las diferencias por acción viven en `recordOutcome` (`:428-456`) y en `planLifecycle` para `update` (versión previa/latest, `:404-415`).

**Inferencia (alta confianza).** Si `then` se define en `AppStep`, aplica **gratis** a update, uninstall, setup y teardown; restringirlo a `install` exige código extra y una rama de validación. Recomiendo uniformidad (ver §4.3), con las consecuencias de producto explícitas: `uninstall` con `then` ejecutaría la limpieza extra **antes** de la comprobación de versión, y su fallo **retendría** el tracking (coherente con `manual uninstall retains tracking`, `tests/app-lifecycle.test.ts:76-97`).

### 3.6 Plataforma: qué NO debe cambiar

**Hecho observado.** Los comandos de App corren con `cwd: home` (`src/app-flow.ts:190`, `:401`, `:467`), sin shell, con stdin EOF y **sin timeout** (`src/process-runner.ts:198-…`, `:27-41` para `captureStdout`/`streamStdout`), con salida capturada y cap de 1 MiB (`APP_OUTPUT_LIMIT`, `src/app-flow.ts:88`, `:466-468`). La resolución portable bloquea ejecutables Windows bajo `/mnt/<drive>/` en WSL y eso ya se refleja como `warning` en el preview (`src/app-flow.ts:190-192`, `:398-401`).

**Hecho observado (frontera de producto ya decidida).** `SPEC.md:125` excluye «Project-scoped Apps, per-project App steps» de V1, y `.scratch/apps/spec.md:178` nombra explícitamente `codegraph init` / `gitnexus analyze` como diferidos. Es decir: **`then` no debe introducir `cwd` ni pasos por proyecto**; si el operador quiere eso, es otra iniciativa.

### 3.7 Compatibilidad hacia atrás del formato

**Hecho observado.** Los campos desconocidos se rechazan con error de campo (`src/app-recipes.ts:34-41`), tanto a nivel receta (`:113-116`) como a nivel paso (`step()` llama a `object(value, ["argv","manual"], field)`, `:53-62`). Por tanto una receta con `then` abierta por una versión anterior falla ruidosamente (`install.then: unsupported recipe field`). `doctor` reporta recetas inválidas con el motivo (`src/doctor.ts:180-182`) y `app validate` sale distinto de cero (`README.md:744-746`).

**Hecho observado.** Los Profiles exportan las recetas completas y las reparsean con `parseAppRecipe` (`src/profile.ts:29`, `:184-192`), así que el campo viaja sin cambios de esquema de Profile y una versión anterior vuelve a fallar ruidosamente en importación; no hay pérdida silenciosa.

**Hecho observado.** La aprobación se invalida por cambio de bytes (`src/app-flow.ts:201-235`): añadir `then` a una receta ya aprobada exige **reaprobación** (comportamiento correcto, no un bug).

**Inferencia (alta confianza).** Un patch release es correcto: no hay migración de estado, no cambia el formato de recibos (`app-approvals/`), ni el de `app-installations/`, ni el de Profiles; el único efecto sobre el usuario es que una receta que use `then` requiere la versión nueva.

---

## 4. Formato recomendado

### 4.1 Forma concreta

```json
{
  "name": "example-tool",
  "install": {
    "argv": ["npm", "install", "-g", "example-tool"],
    "then": [
      { "argv": ["example-tool", "completion", "install", "--yes"] }
    ]
  },
  "update": { "argv": ["npm", "install", "-g", "example-tool"] },
  "uninstall": { "argv": ["npm", "uninstall", "-g", "example-tool"] },
  "version": { "argv": ["example-tool", "--version"], "pattern": "(\\d+\\.\\d+\\.\\d+)" },
  "latest": { "npm": "example-tool" }
}
```

- **Nombre del campo:** `then` (alternativas válidas: `after`, `post`; ver §6-D6). Va **dentro** del paso existente, no a nivel de receta.
- **Tipo:** `then?: readonly { argv: [string, ...string[]] }[]`, `minItems: 1`, **sin** `manual` y **sin** `then` anidado (un `then` dentro de un `then` produce `install.then[1].then: unsupported recipe field` por el propio allowlist).
- **Requiere `argv` en el paso principal** (`{manual: "...", then: [...]}` es inválido: `install.then: requires install.argv`). Motivo: si el paso principal no se ejecuta (manual-only o fallback por fallo de spawn), no hay punto de anclaje determinista para la secuencia, y `--manual-done` debe seguir sin ejecutar comandos no confirmados (§4.4).
- **Etiquetas de preview** (contrato de las cuatro superficies): el paso principal sigue siendo `install`; los extra son `install.then[1]`, `install.then[2]`, … (1-based, coherente con `install.argv`/`setup.pi`). En `setup`/`teardown` con host: `setup.pi.then[1]`.
- **`platform` no cambia:** el `then` vive en el mismo fichero por plataforma.

### 4.2 Comportamiento ante fallo (recomendado)

El paso (principal + `then`) es **una unidad indivisible**:

1. Ejecuta `argv` principal; si falla (exit ≠ 0, señal, salida > 1 MiB) → `failed`, **sin** ejecutar extra y **sin** `recordOutcome`.
2. Si el principal ofrece fallback manual (solo por fallo de spawn/missing executable/WSL block), los `then` **no** se ejecutan; el texto `manual` del paso es responsabilidad del autor de la receta.
3. Extra 1..n en orden; en el primer fallo → se para, **no** se ejecuta `version`, **no** se escribe tracking, y la razón nombra el subcomando con la salida acotada (últimos 4 KiB, como hoy `:478-482`). Texto propuesto:
   `App step failed (install.then[2]: exit 2, signal null): <stdout> <stderr>`.
4. Si **todos** van bien → `version` una sola vez, después del último, y el tracking se escribe igual que hoy (`recordOutcome`).
5. El usuario recupera reejecutando `app install <name> --yes` (reejecuta el principal + extra); la App puede estar instalada y no rastreada, igual que hoy con un `version` que no confirma.

Consecuencias por acción (mismo código, sin ramas nuevas): `update` mantiene su «versión debe cambiar» (`:441-444`); `uninstall` retiene tracking si el extra falla; `setup`/`teardown` no tocan tracking (`:428-437`).

**Alternativa (descartada, ver §6-D3):** ejecutar `version` y escribir tracking aunque un extra falle, devolviendo `failed`. Es más «correcto» respecto a la realidad (`installed` + aviso), pero rompe la unidad del paso, contradice el precedente de Packages y obliga a un estado parcial en el resultado.

### 4.3 Por qué es el diseño más pequeño

Cambios estrictamente necesarios:

| Punto | Hoy | Cambio |
|---|---|---|
| Parser | `step()` `src/app-recipes.ts:53-62` | añadir `then` al allowlist y parsear con `step()` sin `then` |
| Tipo | `AppStep` `:10-13` | + `readonly then?: readonly …[]` |
| Esquema | `src/app-schema.ts:9-13` | + `then` en `properties` |
| Preview de aprobación | `src/app-flow.ts:170-195` | un item por extra |
| Plan | `planStep` `:392-402` | resolver ejecutable/warning por extra |
| Recheck | `recheckPlan` `:417-426` | comparar la lista |
| Ejecución | `executeLifecycle` `:458-494` | bucle con parada |
| CLI | `showPlan` `src/app-cli.ts:145-150` | una línea por comando |
| TUI confirm | `appPlanLines` `src/tui/app-actions.tsx:93-107` | un bloque por comando (ya usa `stepBlockLines`, que acepta lista) |
| TUI updates | `appPreviewItem` `src/tui/updates.ts:388-405` | filas por comando |

No cambia: aprobación/recibos, `app-installations/`, Profiles, WSL, límites de salida, `version`/`latest`, `skills` declaradas, `doctor`, `app remove` de recetas.

### 4.4 `--manual-done` con `then`

**Recomendación:** `--manual-done --yes` **no** ejecuta `then`; se deriva de exigir `argv` en el principal y de que `completeManual` no corre argv (`src/app-flow.ts:521-553`). Debe quedar escrito en README y en la skill: si el autor necesita que los comandos extra se ejecuten tras una instalación manual, los pone en el texto `manual` del paso, no en `then`.

---

## 5. Alternativas descartadas

| # | Alternativa | Por qué se descarta |
|---|---|---|
| A1 | `argv` como lista de avis: `"install": {"argv": [["a"],["b"]]}` | Rompe el tipo existente `readonly [string, ...string[]]` (`src/app-recipes.ts:11`) y hace ambigua la forma (¿array de strings o de arrays?); migración de todas las recetas existentes o doble validación. |
| A2 | `steps: AppStep[]` por acción (lista que sustituye al paso) | Dos formas para lo mismo (o rompes recetas existentes); más ramas de validación y de preview; el caso común (`1 principal + 1 extra`) se lee peor. |
| A3 | Comandos con nombre + referencia (`commands: {...}`, `then: ["nombre"]`) | Framework genérico; `DESIGN.md:105-107` rechaza explícitamente un «generalized plugin framework». Obliga a validar referencias, ciclos y duplicados. |
| A4 | Campo de nivel superior `postinstall` | Duplica la semántica de acción y no cubre update/uninstall; el autor tendría que recordar qué campo aplica a qué acción (y la skill ya se equivoca con «¿dónde va esto?»). |
| A5 | Seguir con `manual` multilínea (lo que hace la skill hoy, `SKILL.md:35`) | No hay ejecución, ni preview por comando, ni confirmación por paso: es exactamente el objetivo de la iniciativa. |
| A6 | Reutilizar `setup`/`teardown` para los comandos extra | Semántica atada a hosts (`PROJECT_HOSTS`) y a una acción distinta; `src/app-recipes.ts:89-93`. No sirve para «paso posterior a la instalación» genérico. |

---

## 6. Decisiones que solo puede tomar el operador

| # | Decisión | Opciones | Recomendación |
|---|---|---|---|
| **D1** | Alcance de `then` | (a) solo user-global, `cwd = home`, sin `cwd` declarable; (b) permitir pasos por proyecto | **(a)**. (b) contradice `SPEC.md:125` y `.scratch/apps/spec.md:178` (`codegraph init`, `gitnexus analyze` diferidos): sería otra iniciativa. |
| **D2** | ¿En qué acciones? | (a) uniforme en `install/update/uninstall/setup/teardown`; (b) solo `install` | **(a)**: mismo código, menos ramas, coherente con `AppStep`; documentarlo. |
| **D3** | Fallo de un extra | (a) falla el paso: para la secuencia, sin `version`, sin tracking, exit 1; (b) escribir tracking y devolver `failed` con aviso | **(a)**, igual que Packages (`src/package-flow.ts:536-585`) y el fallo actual de `install`. La App puede quedar instalada y sin rastrear; se recupera reejecutando `app install`. |
| **D4** | ¿`then` admite entradas `manual`? | (a) solo `argv`; (b) `manual` permitido en la secuencia | **(a)** en V1: (b) exige protocolo de secuencia parcial + atestación manual y amplía el cambio de S a M/L. Se puede relajar después sin romper el formato. |
| **D5** | `--manual-done` con `then` | (a) nunca ejecuta extra; (b) ejecuta extra tras atestiguar | **(a)**, consecuencia de D4. Escribirlo en README y en la skill. |
| **D6** | Nombre del campo | `then` / `after` / `post` | **`then`**: describe orden («después de que esto tenga éxito»), es corto y no insinúa un momento temporal fijo. Es formato visible para el usuario final: conviene confirmación explícita, aunque es de bajo impacto. |
| **D7** | Aviso de compatibilidad en el release | (a) solo CHANGELOG/README; (b) además rechazo controlado en versiones viejas (no es posible retroactivamente) | **(a)**: el rechazo ya es ruidoso (`unsupported recipe field`) y `doctor`/`app validate` lo explican; basta documentar que una receta con `then` requiere ≥ 0.6.20. |

---

## 7. Plan de jobs propuestos

> Integración por PR. **Recomendación de secuencia: J002 y J003 en ese orden, mismo release.**
> **No dividir el parser del flujo de ejecución**: si se publicara solo el parser, una receta con `then` se aprobaría mostrando únicamente el comando principal (`src/app-flow.ts:170-195`) y el `then` se **ignoraría en silencio** en `executeLifecycle`. Es un fallo silencioso, no una mejora parcial.

### J002 — `then`: formato, validación, preview, plan y ejecución (M)
- **Objetivo:** una receta puede declarar comandos extra ordenados en cualquier paso de ciclo de vida; se validan, se muestran en las cuatro superficies y se ejecutan en orden con parada al primer fallo.
- **Ficheros:** `src/app-recipes.ts` (`AppStep` 10-13, `step()` 53-62), `src/app-schema.ts` (`step` 9-13, `APP_RECIPE_SCHEMA` 25-46), `src/app-flow.ts` (`preview` 170-195, `planStep` 392-402, `recheckPlan` 417-426, `executeLifecycle` 458-494), `src/app-cli.ts` (`showPlan` 145-150), `src/tui/app-actions.tsx` (`appPlanLines` 93-107), `src/tui/updates.ts` (`appPreviewItem` 388-405). Tests: `tests/app-recipes.test.ts`, `tests/app-lifecycle.test.ts`, `tests/app-cli.test.ts`, `tests/tui-apps.test.tsx`, `tests/tui-updates-apps.test.tsx`.
- **Criterios de aceptación:**
  1. `parseAppRecipe` acepta `then` en `install/update/uninstall/setup.<host>/teardown.<host>` y rechaza, con ruta de campo: paso manual-only + `then`, `then` vacío, entrada sin `argv`, entrada con `manual`, `then` anidado, y argv que viola user-method.
  2. Recetas sin `then` parsean y se comportan **idénticamente** (los tests actuales siguen verdes sin cambios de expectativa).
  3. `APP_RECIPE_SCHEMA` expone `then` de forma aditiva y el test de acuerdo parser/esquema queda actualizado (el assert de claves exactas `["argv","manual"]` en `tests/app-recipes.test.ts:94-124` es el RED natural).
  4. `preview()` devuelve un item por comando extra con etiqueta `<paso>.then[n]`, argv, ejecutable resuelto, `cwd`, `environment`, `warning` (incluido el bloqueo WSL), en el mismo orden que se ejecutarán.
  5. `planLifecycle` incluye cada extra con su ejecutable; `recheckPlan` rechaza cambios de número, orden, argv o ejecutable con `App step changed; review the preview again`.
  6. `executeLifecycle` ejecuta principal → extras en orden → `version`; el orden de llamadas del runner es exactamente ese.
  7. Ante fallo de un extra: para la secuencia, **no** se ejecuta `version`, **no** se escribe `app-installations/`, resultado `failed` cuyo `reason` nombra el subcomando y conserva la salida acotada; `--manual-done` no ejecuta extras.
  8. CLI imprime una línea por comando antes de `--yes` y devuelve 1 si un extra falla; TUI pinta un bloque por comando y sigue exigiendo `viewport.reachedEnd` antes de `y`.
  9. Preview del lote de Updates muestra cada comando extra como fila `command`.
- **Tests RED esperados (escribir primero):**
  - `tests/app-recipes.test.ts`: nuevo test de `then` (aceptación + cada rechazo con su mensaje) y actualización del acuerdo con el esquema. RED: `install.then: unsupported recipe field` / esquema sin `then`.
  - `tests/app-lifecycle.test.ts`: test de secuencia con runner inyectado (patrón `fixture`, `tests/app-lifecycle.test.ts:6-31`) que afirme la lista de llamadas `[[install], [then1], [then2], [--version]]` y el registro de tracking; y test de fallo en `then[1]` que afirme «sin `--version`, sin tracking, `failed`», más el mensaje `App step changed` al mutar el `then` tras el preview.
  - `tests/app-cli.test.ts`: líneas `install.then[1]: …` en el preview; `install` con extra fallido → exit 1 y sin registro; `--manual-done` no ejecuta extras.
  - `tests/tui-apps.test.tsx`: el preview de confirmación contiene todos los comandos y `y` no actúa antes de la última fila.
  - `tests/tui-updates-apps.test.tsx`: el documento de Updates lista los comandos extra.
- **Check de iniciativa:** code → typecheck, lint, test, script-tests, skills, e2e (ci), pack (ci) (`AGENTS.md` §Check rule).

### J003 — Documentación, skill de recetas y patch release (S)
- **Objetivo:** el formato nuevo queda documentado como fuente de verdad y se publica el patch release.
- **Ficheros:** `README.md` (sección «User-global App recipes», 725-772; y la fila de previews/TUI si aplica 624), `skills/agent-depot-apprecipe/SKILL.md` (fila «Installer needs several commands», 35; «Read the current schema…», 57; paso 2 de Execution Steps, 62), `skills/agent-depot-apprecipe/assets/example.md`, `docs/adr/0007-delegate-app-lifecycle-to-user-recipes.md` (nueva sección de decisión, mismo estilo «Ticket NN»), `CHANGELOG.md` (`## [Unreleased]`, línea 8) y `package.json` (línea 3: `0.6.19` → `0.6.20`).
- **Criterios de aceptación:**
  1. README explica `then`: forma, orden, que requiere `argv`, que un fallo para la secuencia y deja la App probablemente instalada y **sin rastrear**, y que `--manual-done` no ejecuta extras.
  2. La skill deja de decir «use schema-supported ordered steps **only if present**» y pasa a recomendar `then` para instaladores de varios comandos, manteniendo la prohibición de inventar campos.
  3. El ejemplo JSON de la skill sigue pasando el parser real (`tests/apprecipe-skill.test.ts:38-46`) y `pnpm test:skills` está verde. **Orden obligatorio: J003 después de J002.**
  4. ADR 0007 registra la decisión (unidad del paso, parada al primer fallo, sin tracking, uniforme en las cinco acciones, user-global/`cwd = home`).
  5. `CHANGELOG.md` con sección `## [0.6.20]` (Added/Changed) y bump patch en `package.json`; sin tocar dependencias (`docs/releasing.md` §Prepare a release locally).
- **Tests/checks:** `pnpm test:skills`, `pnpm test:pack`, más el tier de iniciativa completo.

### J004 (opcional) — Journey e2e de `then` (S)
- **Objetivo:** un viaje PTY demuestra que un extra visible en el preview se ejecuta y que su fallo se reporta sin tracking.
- **Ficheros:** `tests/fake-app-fixture.ts:46-55` (añadir acción `post` y una **variante** de receta con `then`, sin tocar la receta por defecto que usan los journeys actuales), `tests/e2e-apps.test.ts`, `tests/e2e/README.md` (tabla de escenarios).
- **Aceptación:** preview en TUI/CLI muestra el extra; el log del fixture registra el orden; una variante con extra fallido muestra el fallo y no crea registro. **Solo si el operador quiere cobertura e2e específica**: el tier `e2e (ci)` ya corre para cambios de código.

---

## 8. Mapa de lectura ordenado (base `275ad60e0fad165883d338f62bf11db69e3eaff4`)

| # | Ruta / símbolo | Líneas | Por qué leerlo | Rol |
|---|---|---|---|---|
| 1 | `src/app-recipes.ts` — `AppStep`, `AppRecipe`, `step()`, `parseAppRecipe` | 10-32, 34-41, 53-62, 112-150 | Define el formato y **todos** los rechazos; es donde entra `then` | Comportamiento + contrato |
| 2 | `src/app-schema.ts` — `step`, `APP_RECIPE_SCHEMA` | 9-13, 25-46 | Espejo público del formato (`agent-depot app schema`); debe coincidir con el parser | Contrato |
| 3 | `src/project-manifest.ts` — `parsePortableInstallationMethod`, `ARGV_RULES` | 197-230, 235-249 | Reglas de argv que heredan los extra (sin shell, sin credenciales, sin `.cmd`) | Helper/contrato a reutilizar |
| 4 | `src/app-flow.ts` — `preview()` | 170-195 | Único punto de preview de aprobación; enumera los pasos | Comportamiento |
| 5 | `src/app-flow.ts` — `approvalStatus`/`approve` | 112-114, 201-235 | Aprobación por hash: `then` invalida la aprobación previa, sin migración | Contrato |
| 6 | `src/app-flow.ts` — `inspectEntry`/`inspect` | 239-282 | Sonda `version`; explica por qué una App instalada puede quedar sin tracking | Comportamiento |
| 7 | `src/app-flow.ts` — `planStep`, `planLifecycle` | 392-415 | Congela el plan y resuelve ejecutables | Comportamiento |
| 8 | `src/app-flow.ts` — `recheckPlan` | 417-426 | Punto exacto donde hoy NO se compararía la secuencia | Comportamiento (riesgo) |
| 9 | `src/app-flow.ts` — `executeLifecycle`, `recordOutcome`, `manualFallback`, `completeManual` | 428-494, 503-515, 521-553 | Orden real de ejecución y dónde se escribe tracking; semántica de fallo y de `--manual-done` | Comportamiento |
| 10 | `src/package-flow.ts` — bucle de comandos y `planDifference` | 536-585, 728-738 | **Precedente** de secuencia ordenada con parada al primer fallo y de comparación de planes | Referencia de diseño |
| 11 | `src/app-cli.ts` — `runAppCommand` preview/approve, `runLifecycle`/`showPlan`/`applyPlan` | 31-65, 88-176 | Previews y confirmación CLI, exit codes | Consumidor |
| 12 | `src/tui/app-actions.tsx` — `appPlanLines`, `appRecipePreviewLines`, `handleAppKey` | 93-124, 231-275 (gate en 264) | Previews TUI y la condición de «leer hasta el final antes de `y`» | Consumidor |
| 13 | `src/tui/updates.ts` — `appPreviewItem`, `prepareAppPlans` | 388-405, 441-500 | Preview del lote de Updates | Consumidor |
| 14 | `src/tui/preview-render.ts` — `stepBlockLines`, `StepPreview` | 82-124 | Ya acepta **lista** de pasos: reutilizar sin rediseñar | Helper a reutilizar |
| 15 | `src/process-runner.ts` — `runProcess` | 198-320; opciones 22-41 | Semántica de spawn/captura/timeout/streaming por comando | Dependencia |
| 16 | `docs/adr/0007-delegate-app-lifecycle-to-user-recipes.md` | completo | Frontera de propiedad («App own its artifacts», aprobación = todos los argv, sin rollback) | Documento vinculante |
| 17 | `SPEC.md` (§Apps, exclusions) y `.scratch/apps/spec.md` (§Recipe, Open Questions) | `SPEC.md:45-55`, `:124-125`; `.scratch/apps/spec.md:27-75`, `:178` | Intención de producto y límites ya decididos (sin pasos por proyecto) | Intención |
| 18 | `README.md` §User-global App recipes | 725-772 (campos en 751-752) | Documentación de usuario que hay que actualizar | Documentación |
| 19 | `skills/agent-depot-apprecipe/SKILL.md` + `assets/example.md` | 28-35, 57, 62 + ejemplo completo | Skill que guía a crear recetas; hoy no tiene ruta automatizada multi-comando | Documentación/consumidor |
| 20 | `tests/app-recipes.test.ts` (acuerdo parser/esquema), `tests/app-lifecycle.test.ts` (`fixture`, secuencia, fallos), `tests/apprecipe-skill.test.ts` (ejemplos JSON parseados) | 20-30, 94-124; 6-31, 32-51, 55-75; 38-46 | Patrón de test y RED esperados | Tests |
| 21 | `tests/fake-app-fixture.ts` (receta del fixture e2e) | 46-55 | Solo si se hace J004 | Test/dependencia |
| 22 | `CHANGELOG.md` (`Unreleased`), `package.json` (`version`), `docs/releasing.md` | `CHANGELOG.md:8`, `package.json:3`, `docs/releasing.md` §Prepare | Cierre de patch release | Configuración/documentación |

**Antes de editar, el worker debe reabrir/verificar en su base:** `step()` y el allowlist de `parseAppRecipe`; `preview()`; `recheckPlan`; el bucle de `executeLifecycle`; `showPlan`; `appPlanLines`; `appPreviewItem`; y las evaluaciones exactas de `tests/app-recipes.test.ts` que fijan las claves por paso. Los números de línea de este informe se observaron en `275ad60…` y pueden haberse movido.

---

## 9. Riesgos y verificaciones pendientes

- **R1 (alto) — preview incompleto = consentimiento ciego.** Si `preview()`/`