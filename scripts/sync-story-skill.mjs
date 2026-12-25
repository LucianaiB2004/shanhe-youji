#!/usr/bin/env node
// Keep one discoverable skill source and a plain file for static web downloads.
import { copyFileSync, mkdirSync } from 'node:fs';

const source = new URL('../.agents/skills/story-atlas/SKILL.md', import.meta.url);
const target = new URL('../public/skills/story-atlas/', import.meta.url);
mkdirSync(target, { recursive: true });
copyFileSync(source, new URL('SKILL.md', target));
