import { isZipcodeAnalysisRequest } from './libs';

describe('civic contracts', () => {
  it('accepts a five-digit zipcode payload', () => {
    expect(isZipcodeAnalysisRequest({ zipCode: '85001' })).toBe(true);
  });

  it('rejects invalid zipcode payloads', () => {
    expect(isZipcodeAnalysisRequest({ zipCode: '85-001' })).toBe(false);
    expect(isZipcodeAnalysisRequest({ zipCode: '8500' })).toBe(false);
    expect(isZipcodeAnalysisRequest({})).toBe(false);
  });
});
