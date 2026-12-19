# Keep one coherent runtime entry

Private constants and private arrows may live beside their only consumer. Group by reason to change and use a named binding per declaration. Export at most one runtime constant. The verifier rejects grouped module declarations and multiple exported constants. Use the export check for aliases. Keep independently reusable decisions with their owner. Avoid static containers.

```bash
npm run verify:module-const -- "$PWD/src/app/page.tsx"
```
