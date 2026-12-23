import { describe, expect, it } from 'vitest';
import { calendarLines, type Piece } from '../src/lib/pdfLayout';
import { academicKind, findDates, likelyProgramme, likelySection, readAcademicCalendar } from '../src/lib/academicCalendar';

describe('findDates', () => {
  const days = (s: string) => findDates(s)?.days;
  it('reads single days, lists and ranges in both languages', () => {
    expect(days('21 September 2026')).toEqual(['2026-09-21']);
    expect(days('09 Ekim 2026')).toEqual(['2026-10-09']);
    expect(days('21.09.2026')).toEqual(['2026-09-21']);
    expect(days('September 21, 2026')).toEqual(['2026-09-21']);
    expect(days('07-15 Kasım 2026')).toEqual(['2026-11-07', '2026-11-15']);
    expect(days('04-05-06 May 2027')).toEqual(['2027-05-04', '2027-05-05', '2027-05-06']);
    expect(days('28 Haziran- 23 Temmuz 2027')).toEqual(['2027-06-28', '2027-07-23']);
    expect(days('28 December - 4 January 2027')).toEqual(['2026-12-28', '2027-01-04']);
    expect(days("15 Eylül 2026 saat 10.00'dan 17 Eylül 2026 saat 09.00'a kadar")).toEqual(['2026-09-15', '2026-09-17']);
  });
  it('ignores times, codes and impossible dates', () => {
    expect(findDates('ENG 101-ING 101 at 10.00')).toBeNull();
    expect(findDates('31.02.2026')).toBeNull();
    expect(findDates('2026-2027 Academic Year')).toBeNull();
  });
});

describe('academicKind', () => {
  it.each([
    ['DERSLERİN BAŞLAMASI', 'term_start'], ['LAST DAY OF COURSES', 'term_end'], ['Ara Sınav Notlarının Açıklanması', 'other'],
    ['ARA SINAVLAR', 'midterms'], ['FİNAL SINAVLARI', 'finals'], ['DERSTEN ÇEKİLME', 'withdrawal'], ['DERS EKLEME-BIRAKMA', 'add_drop'],
    ['DERS EKLEME-BIRAKMA DANIŞMAN ONAYLARI', 'other'], ['Kurban Bayramı (Resmî Tatil)', 'holiday'],
    ['2. MODÜL DERSLERİNİN BAŞLAMASI', 'other'], ['LAST SEMESTER EXAM APPLICATIONS', 'other'],
    ['Republic Day (no classes)', 'holiday'],
    ['National Sovereignty and Children’s Day', 'holiday'],
    ['Labour and Solidarity Day', 'holiday'],
    ['Zafer Bayramı', 'holiday'],
    ['Ders yapılmayacak gün', 'holiday'],
    ['Midterm exams (no classes)', 'midterms'],
    ['Last day of classes', 'term_end'],
  ])('%s is %s', (title, kind) => expect(academicKind(title)).toBe(kind));
});

const TEXT = `HAZIRLIK 2026-2027 ÖĞRETİM YILI GÜZ DÖNEMİ
1. MODÜL DERSLERİNİN BAŞLAMASI\t21 Eylül 2026
ÖNLİSANS-LİSANS 2026-2027 ÖĞRETİM YILI GÜZ DÖNEMİ
DERSLERİN BAŞLAMASI\t 21 Eylül 2026
29 Ekim Cumhuriyet Bayramı (Resmî Tatil) (*)\t 28 Ekim 2026 Çarşamba tüm gün ve 29 Ekim 2026 Perşembe tüm gün (*)
29 Ekim 2026 Perşembe Günü Yapılamayan Derslerin Telafisi\t 31 Ekim 2026 Cumartesi
28 Ekim 2026 Çarşamba Yapılamayan Derslerin Telafisi (*)\t Uygun bir gün ve saatte yapılacaktır. (*)
(*)28 Ekim 2026 Çarşamba 08.30-13.00 arası tatile dahil edilmiştir.
FİNAL SINAVLARI\t 04-13 Ocak 2027
2026-2027 ÖĞRETİM YILI BAHAR DÖNEMİ
Ramazan Bayramı (Resmî Tatil)\t 08 Mart 2027 Pazartesi saat 12:00'den sonra, 09 Mart 2027 Salı tam gün, 11 Mart 2027 Perşembe tam gün
LİSANSÜSTÜ 2026-2027 ÖĞRETİM YILI GÜZ DÖNEMİ
DERSLERİN BAŞLAMASI\t 28 Eylül 2026`;

describe('readAcademicCalendar', () => {
  const sections = readAcademicCalendar(TEXT);
  const fall = likelySection(sections, likelyProgramme(sections), '2026-12-23')!;

  it('keeps programmes and semesters apart', () => {
    expect(sections.map((s) => [s.programme, s.term])).toEqual([
      ['HAZIRLIK', 'fall'], ['ÖNLİSANS-LİSANS', 'fall'], ['ÖNLİSANS-LİSANS', 'spring'], ['LİSANSÜSTÜ', 'fall'],
    ]);
    expect(fall.programme).toBe('ÖNLİSANS-LİSANS');
  });
  it('reads holidays, make-up days and exam weeks', () => {
    expect(fall.entries.map((e) => [e.kind, e.start, e.end])).toEqual([
      ['term_start', '2026-09-21', '2026-09-21'], ['holiday', '2026-10-28', '2026-10-29'],
      ['makeup', '2026-10-31', '2026-10-31'], ['finals', '2027-01-04', '2027-01-13'],
    ]);
    expect(fall.entries[2].replaces).toBe('2026-10-29');
  });
  it('knows when a holiday starts at noon', () => {
    const [eve] = sections[2].entries;
    expect([eve.start, eve.end, eve.startTime]).toEqual(['2027-03-08', '2027-03-11', '12:00']);
  });
  it('reads lines without tabs, date first or last', () => {
    const [s] = readAcademicCalendar('21 Eylül 2026 Pazartesi Derslerin başlaması\nLast day of classes: 31 December 2026');
    expect(s.entries.map((e) => [e.title, e.kind, e.start])).toEqual([
      ['Derslerin başlaması', 'term_start', '2026-09-21'], ['Last day of classes', 'term_end', '2026-12-31'],
    ]);
  });
});

describe('calendarLines', () => {
  const at = (x: number, y: number, text: string): Piece => ({ x, y, text, width: text.length * 4.5, height: 9 });
  it('pairs wrapped cells that share no line', () => {
    const page = [
      at(133, 741.3, 'FIRST DAY OF COURSES'), at(335, 741.3, '21 September 2026'),
      at(276, 718.3, '28 September 2026 (Starting at 10.00) until 30'), at(133, 711.5, 'COURSE ADD-DROP'), at(276, 704.8, 'September 2026 (10.00)'),
      at(133, 681.8, 'Make-up classes for courses'), at(320, 681.8, '31 October 2026, Saturday'), at(133, 668.3, 'not held on Thursday, 29'), at(133, 654.8, 'October 2026'),
    ];
    expect(calendarLines(page)).toEqual([
      'FIRST DAY OF COURSES\t21 September 2026',
      'COURSE ADD-DROP\t28 September 2026 (Starting at 10.00) until 30 September 2026 (10.00)',
      'Make-up classes for courses not held on Thursday, 29 October 2026\t31 October 2026, Saturday',
    ]);
  });
  it('keeps the rows of a tight table apart', () => {
    const page = [0, 1, 2].flatMap((i) => [at(50, 700 - i * 12, `${10 + i} October 2026`), at(200, 700 - i * 12, `Event ${'abc'[i]}xx`)]);
    expect(calendarLines(page)).toEqual(['Event axx\t10 October 2026', 'Event bxx\t11 October 2026', 'Event cxx\t12 October 2026']);
  });
});
