import { expect } from 'bun:test';
import cases from '../fixtures/outline.json';
import questions from '../fixtures/question.json';
import { each } from '../testEach';
import { isQuestion, outline } from './outline';

each('outline', cases, (c) => expect(outline(c.events)).toEqual(c.want));
each('question', questions, (c) => expect(isQuestion(c.text)).toBe(c.expected));
