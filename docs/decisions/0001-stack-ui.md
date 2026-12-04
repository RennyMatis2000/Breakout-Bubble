# 0001. Build on Forge in TypeScript with UI Kit screens

- Status: Accepted (the recommendation)
- Area: Language and framework · Reversibility: hard · Call: technical
- Date: 2026-12-04

## Context

Forge runs back-end functions on Node.js, so the back end is TypeScript; the choice is how the Jira panel, Confluence byline and any global page are built. Design is 20% of the judging, and the second developer builds the screens through coding agents.

## Options

| Option | Tradeoff |
|---|---|
| **UI Kit** (chosen, recommended) | Native Atlassian components with no styling work and one toolchain; limited to its component set, and agents need the Forge docs tools. |
| Custom UI | Full control in a familiar React iframe; a build per screen, a strict content-security policy and more styling work. |
| Mixed | UI Kit for the panel, Custom UI for one large page; two toolchains. |

## Decision

UI Kit. The screens are forms, lists, badges and tables that UI Kit covers; the native look serves the Design criterion without design work, and two developers share one toolchain.

Prototype to settle it: Day 1: build the collab panel skeleton in UI Kit with a live Realtime subscription; any view UI Kit cannot express goes in a Frame.

## Consequences

- Front ends use @forge/react and @forge/bridge (invoke, realtime).
- Coding agents get the Forge docs MCP tools for exact UI Kit component references.
- A view UI Kit cannot express uses the Frame component rather than a second toolchain.
