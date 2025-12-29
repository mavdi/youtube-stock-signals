import { describe, it, expect } from 'vitest';
import { EXTRACTION_SYSTEM_PROMPT, EXTRACTION_USER_PROMPT } from '../../lib/prompts.js';

describe('extraction prompts', () => {
  describe('EXTRACTION_SYSTEM_PROMPT', () => {
    it('should mention prediction extraction', () => {
      expect(EXTRACTION_SYSTEM_PROMPT).toContain('prediction');
    });

    it('should mention price target extraction', () => {
      expect(EXTRACTION_SYSTEM_PROMPT).toContain('price target');
    });

    it('should mention timeframe extraction', () => {
      expect(EXTRACTION_SYSTEM_PROMPT).toContain('timeframe');
    });

    it('should note optional fields', () => {
      expect(EXTRACTION_SYSTEM_PROMPT).toContain('optional');
    });
  });

  describe('EXTRACTION_USER_PROMPT', () => {
    it('should include JSON format with new fields', () => {
      const prompt = EXTRACTION_USER_PROMPT('test transcript');
      expect(prompt).toContain('prediction');
      expect(prompt).toContain('priceTarget');
      expect(prompt).toContain('timeframe');
    });

    it('should include transcript in prompt', () => {
      const prompt = EXTRACTION_USER_PROMPT('My test transcript content');
      expect(prompt).toContain('My test transcript content');
    });
  });
});
