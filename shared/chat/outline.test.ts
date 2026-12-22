import { expect } from 'bun:test';
import cases from '../fixtures/outline.json';
import { each } from '../testEach';
import { outline } from './outline';

each('outline', cases, (c) => expect(outline(c.events)).toEqual(c.want));
