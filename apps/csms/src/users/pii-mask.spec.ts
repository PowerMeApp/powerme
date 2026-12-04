/** T236 — hàm che PII tài xế (pii-mask.ts). */
import {
  driverMatchParams,
  escapeLike,
  maskDriver,
  maskEmail,
  maskName,
  maskPhone,
  maskPlate,
  maskTag,
  plateKey,
} from './pii-mask.js';

describe('pii-mask (T236)', () => {
  it('T236-01 họ tên: ký tự đầu mỗi từ theo grapheme, dấu tiếng Việt NFC lẫn NFD', () => {
    expect(maskName('Nguyễn Văn A')).toBe('N*** V*** A');
    expect(maskName('Ánh Đào')).toBe('Á*** Đ***');
    // "Ánh" viết dạng NFD (A + dấu sắc rời) vẫn ra đúng một ký tự có dấu.
    expect(maskName('Ánh  Lê ')).toBe('Á*** L***');
    expect(maskName('Lê')).toBe('L***');
    expect(maskName('   ')).toBe('***');
  });

  it('T236-02 null / undefined giữ null', () => {
    for (const f of [maskName, maskEmail, maskPhone, maskPlate, maskTag]) {
      expect(f(null)).toBeNull();
      expect(f(undefined)).toBeNull();
    }
    expect(maskDriver(null)).toBeNull();
  });

  it('T236-03 SĐT, biển số, UID: *** cố định + ký tự cuối; chuỗi ngắn chỉ còn ***', () => {
    expect(maskPhone('+84901234512')).toBe('***512');
    expect(maskPlate('51A-123.45')).toBe('***.45');
    expect(maskTag('04A1B2C3D4')).toBe('***C3D4');
    expect(maskTag('ABCD')).toBe('***');
    expect(maskTag('ABC')).toBe('***');
    expect(maskPhone('12')).toBe('***');
    // Độ dài bản che không phụ thuộc độ dài chuỗi gốc.
    expect(maskTag('X'.repeat(20))!.length).toBe(maskTag('YYYYYY')!.length);
  });

  it('T236-04 email: ký tự đầu + ***@tên miền; email lạ không lộ phần tên', () => {
    expect(maskEmail('an.nguyen@gmail.com')).toBe('a***@gmail.com');
    expect(maskEmail('Đức@ví-dụ.vn')).toBe('Đ***@ví-dụ.vn');
    expect(maskEmail('a@x.vn')).toBe('***@x.vn');
    expect(maskEmail('khong-co-a-cong')).toBe('***');
    expect(maskEmail('@x.vn')).toBe('***');
    expect(maskEmail('ten@')).toBe('***');
    expect(maskEmail('a"b@c"@d.vn')).toBe('a***@d.vn');
  });

  it('T236-05 maskDriver chỉ che trường có mặt; tìm kiếm: escape LIKE, khoá biển số', () => {
    expect(maskDriver({ driver_id: '7', full_name: 'Trần Bình', phone_number: null })).toEqual({
      driver_id: '7',
      full_name: 'T*** B***',
      phone_number: null,
    });
    expect(escapeLike('50%_a\\b')).toBe('50\\%\\_a\\\\b');
    expect(plateKey('51a-123.45')).toBe('51A12345');
    expect(plateKey('Nguyễn')).toBeNull();
    expect(plateKey('an.nguyen@gmail.com')).toBeNull();
    expect(driverMatchParams('An.Nguyen@Gmail.com')[0]).toBe('an.nguyen@gmail.com');
    expect(driverMatchParams('0901 234 512')[1]).toBe('+84901234512');
  });
});
