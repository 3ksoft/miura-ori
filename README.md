# miura-ori

A WebGPU 3D origami simulator and crease-pattern editor. Explore preset patterns,
draw mountain and valley folds, and play through folding steps.

The simulator requires a browser and GPU with WebGPU support.

## Development

The project uses Bun and the local `@sandblaster/core` package. Link and build
the dependencies described in [AGENTS.md](AGENTS.md), then run:

```sh
bun install
bun run build:artifact
bun run dev
```

`bun run build` regenerates the GPU artifact and builds the browser application.
`bun run typecheck` checks the packages; `bun run test` runs GPU physics tests
with Node and Dawn.

## License

[MIT](LICENSE)
