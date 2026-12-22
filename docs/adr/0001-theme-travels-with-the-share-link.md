---
status: accepted
---

# The Theme travels with the share link

The person who creates a Wrapped picks its Theme and Variant, and both are stored in the shared payload. Everyone who opens the link sees that look, whatever their own system setting is, and a published share cannot be re-themed: changing the Theme means publishing again for a new link.

We chose this because the link preview image is rendered once on the server and cached for good under the share id. A look that followed the viewer's preference, or one that could change after publishing, would let the preview image and the page disagree.

## Considered Options

- **The viewer picks the Theme, kept on their device.** Rejected: the link preview has no viewer, so it could never match the page.
- **One Theme per deployment.** Rejected: the Themes are meant to be a choice for each Wrapped, not for each host.

## Consequences

- The Theme and Variant fields are part of the public input schema, so agents can set them.
- A payload with no Theme, an unknown Theme id, or a Variant its Theme does not have renders as Classic instead of being rejected. Links made before Themes existed keep their look.
