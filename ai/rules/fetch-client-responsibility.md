# Keep the transport client on the request boundary

A `*.client.ts` unit owns communication with an external system. It builds the request, handles transport status and errors, and returns external data. Delegate decoding to the boundary parser and business projection to a mapper called by the composition or application layer allowed to import it.

The lint rule checks mapper module specifiers, named collection transforms, and returned object or array literals. The return check follows conditional branches, `satisfies` expressions, and one local binding. Review the external response contract and verify that the transport unit returns its agreed shape.
