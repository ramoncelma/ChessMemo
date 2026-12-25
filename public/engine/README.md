# Stockfish.js

An unmodified copy of two files from `stockfish` 19.0.2 on npm: the light,
single-threaded build. ChessReMind runs it as a separate program, in a worker, for the
positions Lichess hasn't analysed. See `src/localEngine.ts`.

- Licence: GNU GPL v3, in `COPYING.txt`. Its authors are named at the top of the `.js` file.
- Source code: https://github.com/nmrugg/stockfish.js/tree/v19.0.2

```
2ecba87750dc4dbd47085c1975610980f0cedba87ebab2e47a91f43ba5c3404c  stockfish-19-lite-single.js
ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de  stockfish-19-lite-single.wasm
```

To update: copy the new files with their new names (browsers keep the old ones for good),
change the name in `src/localEngine.ts` and the sums above, check which addresses the `.js`
file contacts, and run the tests. It isn't an npm dependency because the package takes
200 MB.
