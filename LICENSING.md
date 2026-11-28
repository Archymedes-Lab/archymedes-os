# Licensing

**Source-available, not open source.** Different parts of this repository carry different licences on purpose:
the product is source-available for noncommercial use, and the layer that protects customers' data is open so
anyone can audit it and build on it.

| Path | Licence | SPDX |
| --- | --- | --- |
| everything not listed below | [PolyForm Noncommercial 1.0.0](LICENSE) (unchanged standard text) | `PolyForm-Noncommercial-1.0.0` |
| `packages/vault/` | [Apache License 2.0](packages/vault/LICENSE) | `Apache-2.0` |
| `packages/orion/` (vendored from the public Orion repository) | [Apache License 2.0](packages/orion/LICENSE) | `Apache-2.0` |

## What PolyForm Noncommercial allows

Noncommercial use, modification and redistribution under its terms. It also expressly permits use by the
charitable, educational, public research, public safety or health, environmental protection and government
institutions it lists. Those grants are real: such organisations do not need a commercial licence for uses the
terms permit. Read the actual terms rather than a summary. For any other commercial purpose, obtain written
permission first: see [COMMERCIAL.md](COMMERCIAL.md).

## Earlier releases keep their terms

Earlier snapshots of this repository were published under Apache-2.0. **Those grants remain valid** for the
versions that carried them and are not withdrawn; recipients may keep using those versions under Apache-2.0.
The new terms apply to versions published with this notice.

## What is not in the public edition

The hosted service adds proprietary parts that are not in the public edition: the outcome ledger's scoring, company
workspaces and sharing, pooled base rates, the agent's production prompt, and the service that runs the hosted
vault. Nothing in this repository grants rights to them, to customer data, or to any credentials.

## Third-party work

Dependencies and vendored code keep their own licences and notices.
