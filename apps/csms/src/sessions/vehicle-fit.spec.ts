import { vehicleFit } from './vehicle-fit.js';

describe('QA-17 vehicleFit', () => {
  it('xe nhận chậm hơn súng → giới hạn bởi xe', () => {
    expect(vehicleFit('120', 50)).toEqual({
      compatible: true,
      effective_kw: 50,
      limited_by: 'vehicle',
    });
  });
  it('súng chậm hơn xe → giới hạn bởi súng', () => {
    expect(vehicleFit(60, '150.00')).toEqual({
      compatible: true,
      effective_kw: 60,
      limited_by: 'charger',
    });
  });
  it('bằng nhau, hoặc xe không có max_dc_kw → không nói ai giới hạn', () => {
    expect(vehicleFit(120, 120)).toEqual({ compatible: true, effective_kw: 120, limited_by: null });
    expect(vehicleFit(120, null)).toEqual({
      compatible: true,
      effective_kw: 120,
      limited_by: null,
    });
  });
  it('không biết công suất súng → effective_kw null', () => {
    for (const kw of [null, undefined, '0', -5, 'abc', Number.NaN])
      expect(vehicleFit(kw, 50)).toEqual({
        compatible: true,
        effective_kw: null,
        limited_by: null,
      });
  });
});
