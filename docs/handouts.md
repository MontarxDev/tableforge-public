# Handouts and secrets

The DM, or the AI DM through `give_handout`, gives players something physical:

| Kind | Shown as |
|---|---|
| letter | Handwriting on torn parchment (font: **Caveat**, SIL OFL 1.1, self-hosted in `packages/client/public/fonts/caveat/`), with signature and wax seal |
| image | A framed picture (uploaded; large images are downscaled to 1600px WebP in the browser) |
| map | A map snippet on parchment with a compass mark (uploaded image) |
| item | An SRD item card with item art, rarity and SRD text. "Also put it in their pack" grants the item |

**Recipients**: one character, several, or everyone. **Show to table** puts the handout on the shared table screen. That makes it visible to everyone, and the composer says so. The option resets after every send, so a private handout never inherits it.

On a phone, a handout arrives as a full-screen reveal: the wax seal breaks and the letter unfolds, a map unrolls, a picture or item card turns over. It stays in **Journal → Handouts**, where unseen handouts glow. The DM's Handouts list shows who it went to and how many have seen it. The DM can also show a handout on the table, hide it again, or delete it.

## Privacy
- `GET /api/campaigns/:id/handouts` returns only handouts addressed to the caller, to everyone, or shown on the table. The DM sees everything. Players never receive recipient user ids.
- A handout for everyone is announced with a public `handout` event. A private handout uses `dm_handout`, which `eventForViewer` only passes to its recipients (log and SSE). Tool results of `give_handout` are redacted for players like other DM tools.
- Images are stored under `uploads/private/handouts/` (no public URL). They are served only through `/api/handout-img/:handoutId/:sig`. The sig is an HMAC of handout id and file, and the URL is only ever handed to a viewer allowed to see that handout.

Tests: `packages/host/tests/handouts.test.ts`.
