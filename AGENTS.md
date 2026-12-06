# miura-ori — notatki dla agentów

Silnik 3D origami na WebGPU (XPBD + Jacobi + Czebyszew, gradient Bridsona dla kątów dwuściennych, fazowane zgięcia `|._._.|`).

## Łańcuch

```text
@schema-pop/* ──► @sandblaster/core (dist/) ──► @miura/schema ──► @miura/engine ──► @miura/gui
```

## Zasady

- `packages/schema/src/schema.ts` bez komentarzy — jedyne źródło prawdy dla CPU i WGSL.
- Po każdej zmianie `.wgsl`, `packages/schema` albo `definition.ts` uruchom `bun run build:artifact` (runtime ładuje `miura.artifact.generated.ts`).
- Shadery w `packages/engine/src/shaders/*.wgsl` zawierają samo ciało funkcji; nowy shader = plik + `SHADER_NAMES` + wpis w `definition.ts`.
- Unikaj `atomicCompareExchangeWeak` (Safari iOS) oraz pojedynczych structów storage > 32 KiB z wieloma polami (Adreno 610) — używaj płaskich buforów i fixed-point `atomicAdd`.
- Testy GPU lecą pod **Node + Dawn** (`bun run test`, nigdy bezpośrednio pod Bunem); podgląd klatek przez `bun ~/Projects/sandblaster/tools/frames.ts`.

## Komendy

```sh
bun run build:artifact   # linkuje WGSL -> miura.artifact.generated.ts + raport HTML
bun run typecheck        # tsgo / vue-tsc we wszystkich pakietach
bun run test             # testy analityczne fizyki na prawdziwym GPU (Node + Dawn)
bun run dev              # podgląd 3D w Vite (port 5192)
```
