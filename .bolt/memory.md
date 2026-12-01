# Project memory

## Product intent & audience

- App name: **HINA** — a creative AI-assisted video production platform
- Core studios: Chat, Build, Motion Studio, Cinema Studio, Canvas
- Includes an opening/onboarding animation
- Target users: creators wanting AI-assisted video editing with motion graphics and titles
- Next planned feature: beat-synced auto-edit (cuts, motion graphics, titles synced to music beats) for Motion and Cinema studios

## Brand personality & voice

- AI agent is personified as "HINA" (referred to as "she")
- Honest/transparent tone: HINA openly states when she isn't connected or can't do something

## Visual design & UX direction

- Multi-studio layout with distinct workspaces (Chat, Build, Motion, Cinema, Canvas)
- Opening animation/onboarding sequence on app load
- Studios have beat detection and video export capabilities already built
- Canvas supports run history and saved presets
- Cinema Studio supports saved presets and favorites

## Decisions, constraints & rationale

- Project was imported from a public GitHub repo (user made it public to enable access)
- Database tables already exist in this workspace: cinema presets, favorites, canvas run history
- HINA's AI backend is switched on but requires an "XKIRO" API key to function; without it, app honestly shows it's not connected
- Cannot download songs from the internet (copyright concerns)
- Cannot install programs on user's computer (browser app limitation)
- App builds with no errors after import

## Open questions & assumptions

- User has not yet provided the XKIRO AI service key
- Stack details beyond Node.js not yet documented (frontend framework, DB type, etc.)
- Beat-synced auto-edit implementation details not yet defined
- Preview has not been visually verified by the assistant; user hasn't reported whether it looks correct