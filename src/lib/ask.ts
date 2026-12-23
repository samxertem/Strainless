// Ask: answers fixed kinds of questions from what is in the app, in English and Turkish.
// There is no language model. A question is matched to one of the kinds below by its words;
// if words are left over that none of them explains, it says so instead of guessing.

import type {
  AcademicEvent, AttendanceMark, AttendanceRule, Category, Course, CourseFile, CourseTopic, ExtraClass, CourseSession, GradePart, Item, StarredQuote,
} from './types';
import { addDays, dayDiff, effectiveDue, formatDay, formatDue, formatTime, startOfDay, startOfWeek, toDateInput } from './dates';
import { attendanceOf, weekOfTerm, type TimetableData } from './attendance';
import { classesBetween } from './courses';
import { examKind, weekOf, type ExamKind } from './exams';
import { findDates } from './academicCalendar';
import { gradeState, letterFor, neededFor, type GradeStep } from './grades';
import { translate, type Language } from './i18n';
import { editDistance, fold, squash, words } from './textMatch';

export interface AskData {
  items: Item[];
  categoriesById: Map<number, Category>;
  courses: Course[];
  sessions: CourseSession[];
  events: AcademicEvent[];
  extras: ExtraClass[];
  marks: AttendanceMark[];
  rules: AttendanceRule[];
  topics: CourseTopic[];
  files: CourseFile[];
  starred: StarredQuote[];
  grades: GradePart[];
  scale: GradeStep[];
  now: Date;
}

/** Something in the app an answer rests on; tapping it opens it. */
export type Source =
  | { kind: 'item'; id: number; label: string; detail: string }
  | { kind: 'class'; courseId: number; label: string; detail: string }
  | { kind: 'course'; courseId: number; tab: 'attendance' | 'grades' | 'topics' | 'library'; label: string; detail: string }
  | { kind: 'event'; id: number; label: string; detail: string }
  | { kind: 'file'; id: number; label: string; detail: string }
  | { kind: 'star'; id: number; label: string; detail: string };

export interface Answer {
  text: string;
  sources: Source[];
  /** Questions to offer as buttons: the closest ones when unsure, sensible next ones otherwise. */
  suggestions: string[];
  understood: boolean;
  /** The kind of question it was taken for; null when unsure. */
  intent: string | null;
}

// ---------- reading the question ----------

type Intent =
  | 'agenda' | 'next_exam' | 'next_class' | 'classes' | 'absence' | 'deadlines' | 'overdue' | 'starred' | 'files' | 'topics'
  | 'holiday' | 'withdrawal' | 'add_drop' | 'term_end' | 'term_start' | 'finals_week' | 'midterm_week' | 'grade' | 'lecturer' | 'waiting' | 'finished' | 'hello' | 'thanks' | 'week';

/** Words that point to a kind of question, with how strongly. A trailing * also accepts endings (Turkish has many), = only the word itself. */
const SIGNS: Record<Intent, [string, number][]> = {
  agenda: [['neyim', 3], ['neler', 2], ['ne var', 3], ['programim', 3], ['planim', 2], ['yapacak*', 2], ['yapmam', 2], ['got', 2], ['going on', 2], ['agenda', 3], ['plan*', 2], ['busy', 2], ['yogun*', 2], ['coming up', 2], ['happening', 2], ['what do i have', 3], ['what i have', 3], ['isim', 2], ['islerim', 3], ['do i have anything', 3], ['bir sey', 1], ['schedule', 2]],
  next_exam: [['exam*', 3], ['sinav*', 3], ['midterm*', 3], ['final*', 2], ['quiz*', 3], ['vize*', 3], ['test', 2], ['kisa sinav*', 3]],
  next_class: [['next class', 6], ['next lecture', 6], ['next lesson', 6], ['next lab', 6], ['sonraki ders*', 6], ['siradaki ders*', 6], ['bir sonraki ders*', 6], ['where is my', 2], ['hangi sinif*', 3], ['nerede*', 2], ['which room', 3], ['room', 2]],
  classes: [['class*', 3], ['ders*', 3], ['lecture*', 3], ['lesson*', 3], ['timetable', 4], ['ders program*', 4], ['lab', 2], ['labs', 2]],
  absence: [['devamsiz*', 6], ['absen*', 6], ['attendance', 6], ['skip', 5], ['miss', 5], ['missed', 5], ['kacir*', 5], ['yoklama*', 5], ['devam hakk*', 5], ['gitmeme*', 4], ['girmeme*', 4], ['hakkim', 2]],
  deadlines: [['deadline*', 4], ['due', 4], ['teslim*', 4], ['homework*', 4], ['assignment*', 4], ['odev*', 4], ['proje*', 3], ['project*', 3], ['son tarih*', 4], ['hand in', 4], ['submit', 4], ['task*', 3], ['gorev*', 3]],
  overdue: [['overdue', 7], ['late', 4], ['geciken*', 7], ['gecikmis*', 7], ['geciktir*', 6], ['gec kal*', 6], ['behind', 4], ['kacirdigim odev*', 8], ['missed deadline*', 8]],
  starred: [['star*', 6], ['yildiz*', 6], ['highlight*', 5], ['isaretle*', 5], ['marked', 4], ['altini ciz*', 5]],
  files: [['slide*', 5], ['slayt*', 5], ['file*', 4], ['dosya*', 4], ['pdf*', 4], ['notes', 3], ['ders not*', 5], ['material*', 4], ['sunum*', 3], ['library', 4]],
  topics: [['topic*', 5], ['konu*', 5], ['syllabus', 4], ['cover*', 4], ['kapsa*', 4], ['study', 3], ['calis*', 3]],
  holiday: [['holiday*', 6], ['tatil*', 6], ['bayram*', 6], ['day off', 6], ['days off', 6], ['no class*', 5], ['ders yok*', 5]],
  withdrawal: [['withdraw*', 7], ['cekilme*', 7], ['ders birak*', 6], ['drop a course', 6], ['cekilebilir*', 6]],
  add_drop: [['add drop', 8], ['add and drop', 8], ['ekle birak*', 8], ['ekleme birakma*', 8], ['ekle sil*', 8]],
  term_end: [['semester end*', 7], ['term end*', 7], ['classes end', 8], ['courses end', 8], ['last day of', 7], ['dersler ne zaman bit*', 10], ['dersler bit*', 7], ['donem ne zaman bit*', 10], ['donem bit*', 7], ['semester over', 7], ['okul ne zaman bit*', 10], ['derslerin bit*', 7], ['derslerin sona*', 7]],
  term_start: [['semester start*', 7], ['classes start', 8], ['courses start', 8], ['term start*', 7], ['dersler ne zaman basl*', 10], ['dersler basl*', 7], ['donem ne zaman basl*', 10], ['okul ne zaman basl*', 10], ['derslerin basl*', 7]],
  finals_week: [['finals=', 5], ['finaller*', 6], ['final week', 7], ['final hafta*', 7], ['exam period', 6]],
  midterm_week: [['midterm week', 8], ['vize hafta*', 8], ['ara sinav hafta*', 8], ['midterms start', 8], ['midterms=', 5], ['vizeler*', 6]],
  grade: [['grade*', 5], ['do i need', 6], ['need on', 6], ['need to get', 6], ['need from', 5], ['kac almam', 8], ['kac alma*', 7], ['not ortalama*', 6], ['average', 5], ['ortalama*', 5], ['gecmek*', 5], ['gecmem*', 5], ['pass', 4], ['notum', 6], ['puan*', 4], ['score', 4], ['kac lazim', 6], ['harf not*', 6]],
  lecturer: [['who teach*', 7], ['instructor*', 6], ['lecturer=', 6], ['professor*', 6], ['teacher*', 6], ['hoca*', 6], ['kim veriyor', 7], ['ogretim uyesi', 6]],
  waiting: [['waiting', 6], ['bekleyen*', 6], ['bekledig*', 6], ['beklemede*', 6]],
  finished: [['finish*', 5], ['completed', 6], ['done', 4], ['bitirdi*', 6], ['tamamla*', 6], ['yaptigim', 4], ['yaptim', 5]],
  hello: [['hello', 5], ['hi', 5], ['hey', 5], ['merhaba', 5], ['selam', 5], ['gunaydin', 5], ['good morning', 5], ['iyi aksamlar', 5], ['help', 5], ['yardim', 5], ['what can you do', 9], ['ne yapabilir*', 9], ['neler yapabilir*', 9]],
  thanks: [['thanks', 6], ['thank you', 6], ['tesekkur*', 6], ['sagol*', 6], ['eyvallah', 6]],
  week: [['which week', 8], ['what week', 8], ['kacinci hafta*', 8], ['hangi hafta*', 7]],
};

/** Words that carry no meaning of their own here; anything else must be explained by the question kind. */
const FILLER = new Set((
  'a an the i me my mine we our you your it its is am are was were be been do does did can could will would should shall may might have has had of for in on at to by with from and or so ' +
  'any some there this that these those what whats which when whens where how many much long left more still time date day days hour hours please tell show give list find about ' +
  'just next upcoming coming first soon now all every each until till before after between during get take allowed until far am im ive id need want know go went much not no then than up if ' +
  'ben benim bana beni bir bu su o mi mu var varmi yok ne neyim neyin neye neyi neler neleri nelerin zaman nezaman kac kacta hangi hangisi nerede nasil icin ile ve veya ya da de daha cok en acaba lutfen bana goster soyle listele bul ' +
  'isler isleri islerim saat saatim gun gunu tarih tarihi tarihleri kaldi kalan kalmis oldu olan olacak hakkim hakki sonra sonraki siradaki once ilk su an simdi hic baska kadar beri icinde olarak mevcut ' +
  'must kere tane sene yil donem donemde semester term course courses dersi dersin dersinin derste dersten dersinde dersim derslerim ders class start starts end ends basliyor bitiyor basla bitis lazim gerek gerekiyor gerekli almam ' +
  'week weeks hafta haftalik haftada haftanin month ay ayda today tomorrow yesterday bugun yarin dun tonight aksam sabah morning evening afternoon ogleden').split(' '));

const matches = (word: string, sign: string): boolean => {
  if (sign.endsWith('*')) {
    const stem = sign.slice(0, -1);
    if (word.startsWith(stem)) return true;
    return stem.length >= 5 && editDistance(word.slice(0, stem.length), stem, 1) <= 1;
  }
  if (sign.endsWith('=')) return word === sign.slice(0, -1); // a slip away from another word ("lecturer", "lectures")
  if (word === sign) return true;
  return sign.length >= 5 && word.length >= 4 && editDistance(word, sign, 1) <= 1;
};

interface Range {
  from: Date;
  to: Date;
  /** "this week", in the language of the question. */
  label: string;
  one: boolean;
}

interface Question {
  language: Language;
  words: string[];
  used: boolean[];
  course: Course | null;
  /** Something that looks like a course code but isn't one of the courses. */
  unknownCourse: string | null;
  range: Range | null;
  week: number | null;
  exam: ExamKind | null;
  target: number | string | null;
}

const TURKISH = /[ğşıİçöü]|\b(ne|neyim|bu|hafta|zaman|kac|var|yarin|bugun|ders|sinav|odev|devamsizlik|hangi|nerede|kim|hoca|konu|tatil|vize|merhaba|selam|tesekkurler|yildiz\w*|geciken|bekleyen|mi|hakkim|kaldi|donem|gun|gunu|pazartesi|sali|carsamba|persembe|cuma|cumartesi|pazar|gelecek|icin|not|notum|almam)\b/i;
const ENGLISH = /\b(what|whats|when|where|which|who|how|do|does|did|is|my|the|have|next|this|today|tomorrow|week|exam|class|classes|homework|due|show|much|many|can|need|in|for|any|hello|hi|thanks)\b/i;

export function languageOf(text: string, fallback: Language): Language {
  const s = fold(text);
  const tr = TURKISH.test(text) || TURKISH.test(s);
  const en = ENGLISH.test(s);
  if (tr === en) return /[ğşıİ]/.test(text) ? 'tr' : fallback;
  return tr ? 'tr' : 'en';
}

const WEEKDAYS: string[][] = [
  ['monday', 'mon', 'pazartesi'], ['tuesday', 'tue', 'sali'], ['wednesday', 'wed', 'carsamba'], ['thursday', 'thu', 'persembe'],
  ['friday', 'fri', 'cuma'], ['saturday', 'sat', 'cumartesi'], ['sunday', 'sun', 'pazar'],
];
const MONTHS: string[][] = [
  ['january', 'ocak'], ['february', 'subat'], ['march', 'mart'], ['april', 'nisan'], ['may', 'mayis'], ['june', 'haziran'],
  ['july', 'temmuz'], ['august', 'agustos'], ['september', 'eylul'], ['october', 'ekim'], ['november', 'kasim'], ['december', 'aralik'],
];

function findCourse(q: string[], used: boolean[], courses: Course[]): { course: Course | null; unknown: string | null } {
  // By code, over one or two words ("ee301", "ee 301", "ee301de", "EE 301'de").
  for (const c of courses) {
    const code = squash(c.name);
    if (code.length < 2) continue;
    for (let i = 0; i < q.length; i++) {
      for (const size of [1, 2, 3]) {
        if (i + size > q.length) break;
        const text = q.slice(i, i + size).join('');
        const rest = text.slice(code.length);
        if (text.startsWith(code) && (rest === '' || (/\d$/.test(code) && /^(d[ae]n?|t[ae]n?|[iu]n?|[ae]|n[iu]n|y[aeiu]|l[ae]r\w*)$/.test(rest)))) {
          for (let k = i; k < i + size; k++) used[k] = true;
          return { course: c, unknown: null };
        }
      }
    }
  }
  const codeLike = /(?:^|\s)([a-z]{2,5})\s?(\d{3,4})(?=\D|$)/.exec(q.join(' '));
  if (codeLike && !MONTHS.flat().includes(codeLike[1]) && !FILLER.has(codeLike[1])) return { course: null, unknown: `${codeLike[1].toUpperCase()} ${codeLike[2]}` };

  // By a word of its title that only one course has ("signals").
  const skip = new Set(['introduction', 'engineering', 'giris', 'design', 'project', 'projects', 'systems', 'course', 'final', 'computer', 'week']);
  let best: { course: Course; score: number; at: number[] } | null = null;
  let tie = false;
  for (const c of courses) {
    const title = [...new Set(words(`${c.title} ${/\d/.test(c.name) ? '' : c.name}`))].filter((w) => w.length >= 4 && !skip.has(w));
    const at: number[] = [];
    let score = 0;
    q.forEach((w, i) => {
      if (used[i] || w.length < 4 || FILLER.has(w)) return;
      const hit = title.find((x) => x === w || (w.length >= 5 && (x.startsWith(w) || w.startsWith(x))) || (w.length >= 6 && editDistance(x, w, 1) <= 1));
      if (hit) { at.push(i); score += hit.length; }
    });
    if (!score) continue;
    if (!best || score > best.score) { best = { course: c, score, at }; tie = false; }
    else if (score === best.score) tie = true;
  }
  if (best && !tie) {
    for (const i of best.at) used[i] = true;
    return { course: best.course, unknown: null };
  }
  return { course: null, unknown: null };
}

function findRange(q: string[], used: boolean[], original: string, now: Date, lang: Language): Range | null {
  const today = startOfDay(now);
  const tr = (s: string, vars?: Record<string, string>) => translate(lang, s, vars);
  const text = ` ${q.join(' ')} `;
  const take = (phrase: string): boolean => {
    const parts = phrase.split(' ');
    const at = q.findIndex((_, i) => parts.every((p, k) => q[i + k] === p || (p.length >= 5 && (q[i + k] ?? '').length >= 5 && editDistance(q[i + k], p, 1) <= 1)));
    if (at < 0) return false;
    parts.forEach((_, k) => { used[at + k] = true; });
    return true;
  };
  const dayRange = (d: Date, label: string): Range => ({ from: d, to: d, label, one: true });
  const monday = startOfWeek(today);

  const dates = findDates(original) ?? (() => {
    const m = /\b(\d{1,2})\s+(\p{L}{3,9})/u.exec(fold(original));
    const month = m ? MONTHS.findIndex((names) => names.some((n) => m[2].startsWith(n))) : -1;
    if (!m || month < 0) return null;
    let found = findDates(`${m[1]} ${MONTHS[month][0]} ${now.getFullYear()}`);
    if (found && dayDiff(now, new Date(`${found.days[0]}T00:00`)) < -120) found = findDates(`${m[1]} ${MONTHS[month][0]} ${now.getFullYear() + 1}`);
    return found;
  })();
  if (dates) {
    q.forEach((w, i) => { if (/^\d+$/.test(w) || MONTHS.some((m) => m.some((n) => w.startsWith(n)))) used[i] = true; });
    const from = new Date(`${dates.days[0]}T00:00`);
    const to = new Date(`${dates.days.at(-1)}T00:00`);
    return { from, to, label: formatDay(from, lang) + (dayDiff(from, to) ? ` – ${formatDay(to, lang)}` : ''), one: !dayDiff(from, to) };
  }

  if (take('day after tomorrow') || take('obur gun') || take('ertesi gun')) return dayRange(addDays(today, 2), formatDay(addDays(today, 2), lang));
  if (take('tomorrow') || take('yarin')) return dayRange(addDays(today, 1), tr('Tomorrow'));
  if (take('today') || take('bugun') || take('tonight')) return dayRange(today, tr('Today'));
  if (take('yesterday') || take('dun')) return dayRange(addDays(today, -1), tr('Yesterday'));
  if (take('next week') || take('gelecek hafta') || take('gelecek haftanin') || take('haftaya') || take('onumuzdeki hafta') || take('oteki hafta')) return { from: addDays(monday, 7), to: addDays(monday, 13), label: tr('Next week'), one: false };
  if (take('last week') || take('gecen hafta') || take('gecen haftanin')) return { from: addDays(monday, -7), to: addDays(monday, -1), label: tr('Last week'), one: false };
  if (take('weekend') || take('hafta sonu') || take('haftasonu')) return { from: addDays(monday, 5), to: addDays(monday, 6), label: tr('This weekend'), one: false };
  if (take('this week') || take('bu hafta') || take('bu haftaki') || take('bu haftanin') || / haftalik /.test(text)) return { from: today, to: addDays(monday, 6), label: tr('This week'), one: false };
  if (take('this month') || take('bu ay')) return { from: today, to: new Date(today.getFullYear(), today.getMonth() + 1, 0), label: tr('This month'), one: false };
  if (take('next month') || take('gelecek ay') || take('onumuzdeki ay')) return { from: new Date(today.getFullYear(), today.getMonth() + 1, 1), to: new Date(today.getFullYear(), today.getMonth() + 2, 0), label: tr('Next month'), one: false };
  for (const [i, names] of WEEKDAYS.entries()) {
    const at = q.findIndex((w) => names.some((n) => w === n || (n.length > 3 && !['cuma', 'pazar'].includes(n) && w.startsWith(n)) || (['cuma', 'pazar', 'sali'].includes(n) && /^(cuma|pazar|sali)(ya|ye|yi|gunu|lari|a|i)?$/.test(w) && w.startsWith(n))));
    if (at < 0) continue;
    used[at] = true;
    let day = addDays(monday, i);
    if (day < today) day = addDays(day, 7);
    return dayRange(day, formatDay(day, lang));
  }
  for (const [i, names] of MONTHS.entries()) {
    const at = q.findIndex((w) => names.some((n) => w === n || (n.length >= 4 && w.startsWith(n))) && w !== 'may' && w !== 'mart');
    if (at < 0) continue;
    used[at] = true;
    const year = today.getFullYear() + (i < today.getMonth() - 4 ? 1 : i > today.getMonth() + 8 ? -1 : 0);
    const from = new Date(year, i, 1);
    return { from, to: new Date(year, i + 1, 0), label: new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { month: 'long' }).format(from), one: false };
  }
  return null;
}

function read(text: string, data: AskData, fallback: Language): Question {
  const language = languageOf(text, fallback);
  // "EE 301'de" → "ee 301 de"; apostrophes separate Turkish endings.
  const q = words(text.replace(/['’]/g, ' '));
  const used = q.map(() => false);
  const { course, unknown } = findCourse(q, used, data.courses);
  const joined = q.join(' ');
  const weekMatch = /\b(?:week|hafta)\s+(\d{1,2})\b/.exec(joined) ?? /\b(\d{1,2})\s+(?:hafta\w*|week)\b/.exec(joined);
  const week = weekMatch ? Number(weekMatch[1]) : null;
  if (week) q.forEach((w, i) => { if (w === String(week)) used[i] = true; });
  const range = week ? null : findRange(q, used, text, data.now, language);
  const exam: ExamKind | null = q.some((w) => matches(w, 'midterm*') || matches(w, 'vize*')) || / ara sinav/.test(` ${joined}`) ? 'midterm'
    : q.some((w) => /^final/.test(w)) ? 'final' : q.some((w) => /^quiz/.test(w)) || /kisa sinav/.test(joined) ? 'quiz' : null;

  let target: Question['target'] = null;
  const letter = /\b(aa|ba|bb|cb|cc|dc|dd|fd)\b/.exec(joined);
  const number = q.findIndex((w, i) => !used[i] && /^\d{2,3}$/.test(w) && Number(w) <= 100);
  if (letter) { target = letter[1].toUpperCase(); used[q.indexOf(letter[1])] = true; }
  else if (number >= 0) { target = Number(q[number]); used[number] = true; }
  return { language, words: q, used, course, unknownCourse: unknown, range, week, exam, target };
}

/** Scores every kind of question. A kind's words are marked, so left-over words show what wasn't understood. */
function rank(q: Question): { intent: Intent; score: number; leftovers: number }[] {
  return (Object.keys(SIGNS) as Intent[]).map((intent) => {
    const explained = q.words.map((w, i) => q.used[i] || FILLER.has(w) || w.length < 2);
    let score = 0;
    for (const [sign, weight] of SIGNS[intent]) {
      const parts = sign.split(' ');
      const at = q.words.findIndex((_, i) => parts.every((p, k) => q.words[i + k] !== undefined && matches(q.words[i + k], p)));
      if (at < 0) continue;
      score += weight;
      parts.forEach((_, k) => { explained[at + k] = true; });
    }
    // A letter grade in the question ("for BB") is only ever about grades.
    if (intent === 'grade' && score > 0 && typeof q.target === 'string') score += 4;
    return { intent, score, leftovers: explained.filter((e) => !e).length };
  }).filter((r) => r.score > 0).sort((a, b) => b.score - b.leftovers - (a.score - a.leftovers));
}

// ---------- answering ----------

/** Offered when a question isn't clear, so each one has to be understood in both languages. */
export const EXAMPLES: Partial<Record<Intent, string>> = {
  agenda: 'What do I have this week?', next_exam: 'When is my next exam?', next_class: 'When is my next class?', classes: 'Which classes do I have tomorrow?',
  absence: 'How many hours can I still miss?', deadlines: 'What is due this week?', overdue: 'What is overdue?', starred: 'What did I star this week?',
  files: 'Show the slides for this week', topics: 'Which topics are on my next exam?', holiday: 'When is the next holiday?', withdrawal: 'When is the withdrawal deadline?',
  add_drop: 'When is add/drop?', term_end: 'When do classes end?', term_start: 'When do classes start?', finals_week: 'When are the finals?', midterm_week: 'When are the midterms?',
  grade: 'What do I need on the final?', lecturer: 'Who teaches this course?', waiting: 'What am I waiting for?', finished: 'What did I finish this week?', week: 'Which week are we in?',
};

/** Questions worth offering above the text box, chosen by what is in the app. */
export function suggestedQuestions(data: AskData, lang: Language): string[] {
  const s = (key: string) => translate(lang, key);
  const out = [s('What do I have this week?')];
  if (data.items.some((i) => i.status !== 'done' && examKind(i, data.categoriesById.get(i.category_id)))) out.push(s('When is my next exam?'));
  if (data.sessions.length) out.push(s('When is my next class?'));
  if (data.rules.length) out.push(s('How many hours can I still miss?'));
  if (data.events.some((e) => e.kind === 'holiday')) out.push(s('When is the next holiday?'));
  if (data.starred.length) out.push(s('What did I star this week?'));
  if (data.grades.some((g) => g.score === null)) out.push(s('What do I need on the final?'));
  out.push(s('What is due this week?'));
  return [...new Set(out)].slice(0, 6);
}

export function ask(text: string, data: AskData, interfaceLanguage: Language): Answer {
  const q = read(text, data, interfaceLanguage);
  const lang = q.language;
  const T = (key: string, vars?: Record<string, string | number>) => translate(lang, key, vars);
  let best: ReturnType<typeof rank>[number] | undefined;
  const answer = (body: string, sources: Source[] = [], next: string[] = []): Answer =>
    ({ text: body, sources, suggestions: next.map((n) => T(n)), understood: true, intent: best?.intent ?? null });

  const ranked = rank(q);
  const unsure = (body?: string): Answer => {
    const near = ranked.map((r) => EXAMPLES[r.intent]).filter((e): e is string => Boolean(e)).map((e) => T(e));
    return {
      text: body ?? T('I’m not sure what you mean. Did you want to ask one of these?'), sources: [], understood: false, intent: null,
      suggestions: [...new Set([...near, ...suggestedQuestions(data, lang)])].slice(0, 3),
    };
  };
  if (!q.words.length) return unsure();
  if (q.unknownCourse) return unsure(T('I can’t find a course called {code}.', { code: q.unknownCourse }));

  best = ranked[0];
  // "this week?" or "EE 301?" alone: a range means the agenda.
  if (!best && q.range && q.words.every((w, i) => q.used[i] || FILLER.has(w))) best = { intent: 'agenda', score: 3, leftovers: 0 };
  if (!best || best.score < 2) return unsure();
  if (best.leftovers >= 2 || (best.leftovers === 1 && best.score < 5)) return unsure();

  // "EE 301 finali ne zaman": one course's final, not the exam period.
  // The same when the calendar doesn't have the period but the exams themselves are in the app.
  if (best.intent === 'finals_week' || best.intent === 'midterm_week') {
    const [period, kind] = best.intent === 'finals_week' ? ['finals', 'final'] : ['midterms', 'midterm'];
    const known = data.events.some((e) => e.kind === period);
    if (q.course || (!known && data.items.some((i) => i.status !== 'done' && examKind(i, data.categoriesById.get(i.category_id)) === kind))) best = { ...best, intent: 'next_exam' };
  }

  const { now } = data;
  const today = startOfDay(now);
  const timetable: TimetableData = data;
  const inCourse = <X,>(list: X[], name: (x: X) => string | null | undefined) => (q.course ? list.filter((x) => name(x) === q.course!.name) : list);
  const about = q.course ? `${q.course.name}: ` : '';

  const itemSource = (i: Item): Source => ({
    kind: 'item', id: i.id, label: i.title, detail: [i.course && !i.title.includes(i.course) ? i.course : '', i.due_at ? formatDue(i, now, lang) : T('no date')].filter(Boolean).join(' · '),
  });
  const classesIn = (from: Date, to: Date) => {
    const all = classesBetween(data.sessions, data.courses, from, to, timetable);
    const cancelled = new Set(data.marks.filter((m) => m.status === 'cancelled').map((m) => `${m.course_id}|${m.day}|${m.start_time}`));
    return inCourse(all, (c) => c.course.name).filter((c) => !cancelled.has(`${c.course.id}|${c.day}|${c.session.start_time}`));
  };
  const classSource = (c: ReturnType<typeof classesIn>[number], withDay: boolean): Source => ({
    kind: 'class', courseId: c.course.id, label: c.course.name,
    detail: [withDay ? relativeDay(c.start) : '', `${c.session.start_time}–${c.session.end_time}`, c.session.location].filter(Boolean).join(' · '),
  });
  const relativeDay = (d: Date) => {
    const n = dayDiff(now, d);
    return n === 0 ? T('Today') : n === 1 ? T('Tomorrow') : formatDay(d, lang);
  };
  const inDays = (d: Date) => {
    const n = dayDiff(now, d);
    return n === 0 ? T('today') : n === 1 ? T('tomorrow') : T('in {n} days', { n });
  };
  const open = inCourse(data.items.filter((i) => i.status !== 'done'), (i) => i.course);
  const due = (i: Item) => effectiveDue(i);
  const dueIn = (r: { from: Date; to: Date }) =>
    open.filter((i) => { const d = due(i); return d && startOfDay(d) >= startOfDay(r.from) && startOfDay(d) <= startOfDay(r.to); })
      .sort((a, b) => due(a)!.getTime() - due(b)!.getTime());
  const eventSource = (e: AcademicEvent): Source => ({
    kind: 'event', id: e.id, label: e.title,
    detail: formatDay(new Date(`${e.start_day}T00:00`), lang) + (e.end_day !== e.start_day ? ` – ${formatDay(new Date(`${e.end_day}T00:00`), lang)}` : ''),
  });
  const eventAnswer = (kind: AcademicEvent['kind'], upcoming: string, running: string, missing: string): Answer => {
    const key = toDateInput(now);
    const list = data.events.filter((e) => e.kind === kind && e.end_day >= key && (!q.range || (e.start_day <= toDateInput(q.range.to) && e.end_day >= toDateInput(q.range.from))));
    if (!data.events.length) return answer(T('Your academic calendar isn’t in the app yet. Add it from the Calendar page and I can answer this.'));
    const e = list[0];
    if (!e) return answer(T(missing));
    const start = new Date(`${e.start_day}T00:00`);
    const end = new Date(`${e.end_day}T00:00`);
    const running_ = e.start_day <= key && e.end_day !== e.start_day;
    return answer(running_ ? T(running, { title: e.title, day: formatDay(end, lang) }) : T(upcoming, { title: e.title, day: formatDay(start, lang), when: inDays(start) }), [eventSource(e)]);
  };
  const week = (): Range => q.range ?? { from: today, to: addDays(startOfWeek(today), 6), label: T('This week'), one: false };

  switch (best.intent) {
    case 'hello': return { text: T('Hello! Ask me about your classes, exams, deadlines, attendance, files or holidays.'), sources: [], suggestions: suggestedQuestions(data, lang).slice(0, 4), understood: true, intent: 'hello' };
    case 'thanks': return answer(T('You’re welcome. Take it one thing at a time.'));

    case 'agenda': {
      const r = week();
      const tasks = dueIn(r);
      const classes = classesIn(r.from, r.to).filter((c) => c.end > now || !r.one || dayDiff(now, r.from) !== 0);
      const events = q.course ? [] : data.events.filter((e) => {
        const [from, to] = [toDateInput(r.from), toDateInput(r.to)];
        // Long periods (withdrawal) matter when they open or close; days off and exam weeks all along.
        return e.kind !== 'other' && e.start_day <= to && e.end_day >= from && (e.no_classes || e.start_day >= from || e.end_day <= to);
      });
      if (!tasks.length && !classes.length && !events.length) return answer(T('{when}: nothing planned. Enjoy the quiet.', { when: about + r.label }));
      const parts = [
        tasks.length ? T(tasks.length === 1 ? '1 thing due' : '{n} things due', { n: tasks.length }) : '',
        classes.length ? T(classes.length === 1 ? '1 class' : '{n} classes', { n: classes.length }) : '',
      ].filter(Boolean);
      const body = parts.length ? parts.join(T(' and ')) : events[0].title;
      return answer(`${about}${r.label}: ${body}.`, [...tasks.map(itemSource), ...events.map(eventSource), ...classes.slice(0, r.one ? 12 : 8).map((c) => classSource(c, !r.one))]);
    }

    case 'next_exam': {
      const exams = open
        .map((item) => ({ item, kind: examKind(item, data.categoriesById.get(item.category_id)), at: due(item) }))
        .filter((e) => e.kind && e.at && e.at >= now && (!q.exam || e.kind === q.exam) && (!q.range || (startOfDay(e.at) >= q.range.from && startOfDay(e.at) <= q.range.to)))
        .sort((a, b) => a.at!.getTime() - b.at!.getTime());
      if (!exams.length) {
        if (!q.course && !q.range && (q.exam === 'final' || q.exam === 'midterm')) {
          const period = data.events.find((e) => e.kind === (q.exam === 'final' ? 'finals' : 'midterms') && e.end_day >= toDateInput(now));
          if (period) return answer(T('{title}: from {day}, {when}. None of your own exams has a date yet.', { title: period.title, day: formatDay(new Date(`${period.start_day}T00:00`), lang), when: inDays(new Date(`${period.start_day}T00:00`)) }), [eventSource(period)]);
        }
        return answer(about + (q.range ? T('No exams {when}.', { when: q.range.label.toLocaleLowerCase(lang === 'tr' ? 'tr' : 'en') }) : T('No upcoming exam in the app.')));
      }
      const first = exams[0];
      return answer(T('{title} is {when}: {day}.', { title: first.item.course && !first.item.title.includes(first.item.course) ? `${first.item.course} ${first.item.title}` : first.item.title, when: inDays(first.at!), day: formatDue(first.item, now, lang) }),
        exams.slice(0, 5).map((e) => itemSource(e.item)), ['Which topics are on my next exam?']);
    }

    case 'next_class':
    case 'classes': {
      if (!data.sessions.length && !data.extras.length) return answer(T('No timetable yet. Add class times when you edit a course.'));
      if (q.range && best.intent === 'classes') {
        const list = classesIn(q.range.from, q.range.to);
        if (!list.length) {
          const off = data.events.find((e) => e.no_classes && e.start_day <= toDateInput(q.range!.from) && e.end_day >= toDateInput(q.range!.to));
          return answer(`${about}${off ? T('No classes {when}: {title}.', { when: q.range.label.toLocaleLowerCase(lang === 'tr' ? 'tr' : 'en'), title: off.title }) : T('No classes {when}.', { when: q.range.label.toLocaleLowerCase(lang === 'tr' ? 'tr' : 'en') })}`, off ? [eventSource(off)] : []);
        }
        return answer(`${about}${q.range.label}: ${T(list.length === 1 ? '1 class' : '{n} classes', { n: list.length })}.`, list.slice(0, 20).map((c) => classSource(c, !q.range!.one)));
      }
      const next = classesIn(q.range?.from ?? today, q.range?.to ?? addDays(today, 60)).filter((c) => c.start > now);
      if (!next.length) return answer(about + T('No more classes in the timetable.'));
      const c = next[0];
      const where = c.session.location ? T(', in {room}', { room: c.session.location }) : '';
      return answer(T('{course}, {day} at {time}{where}.', { course: c.course.name, day: relativeDay(c.start).toLocaleLowerCase(lang === 'tr' ? 'tr' : 'en') === T('today') ? T('today') : relativeDay(c.start), time: formatTime(c.start), where }), next.slice(0, 3).map((x) => classSource(x, true)));
    }

    case 'absence': {
      const counted = data.courses.filter((c) => (!q.course || c.id === q.course.id) && data.rules.some((r) => r.course_id === c.id));
      if (!counted.length) {
        return answer(q.course ? T('Attendance isn’t set up for {course} yet. Open its Attendance tab to add the limit.', { course: q.course.name }) : T('Attendance isn’t set up yet. Open a course and its Attendance tab to add the limit.'),
          q.course ? [{ kind: 'course', courseId: q.course.id, tab: 'attendance', label: q.course.name, detail: T('Attendance') }] : []);
      }
      const rows = counted.flatMap((c) => attendanceOf(c, data.rules.find((r) => r.course_id === c.id)!, timetable, data.marks, now).map((p) => ({ c, p })));
      const sources: Source[] = rows.map(({ c, p }) => ({
        kind: 'course', courseId: c.id, tab: 'attendance', label: p.part === 'lab' ? `${c.name} ${T('Lab')}` : c.name,
        detail: T('{missed} of {allowed} hours used', { missed: num(p.missed, lang), allowed: p.allowed }),
      }));
      if (q.course) {
        return answer(rows.map(({ c, p }) => {
          const name = p.part === 'lab' ? T('{course} labs', { course: c.name }) : c.name;
          return p.left < 0 ? T('{course}: you are {n} hours over the limit of {allowed}. It’s worth talking to your lecturer.', { course: name, n: num(-p.left, lang), allowed: p.allowed })
            : p.left === 0 ? T('{course}: you have used all {allowed} hours.', { course: name, allowed: p.allowed })
            : T(p.left === 1 ? '{course}: you can miss 1 more hour.' : '{course}: you can miss {n} more hours.', { course: name, n: num(p.left, lang) });
        }).join('\n'), sources);
      }
      const tightest = [...rows].sort((a, b) => a.p.left - b.p.left)[0];
      return answer(T('The one to watch is {course}: {n} hours left.', { course: tightest.c.name, n: num(Math.max(0, tightest.p.left), lang) }), sources);
    }

    case 'deadlines': {
      const list = q.range ? dueIn(q.range) : open.filter((i) => due(i) && due(i)! >= now).sort((a, b) => due(a)!.getTime() - due(b)!.getTime());
      if (!list.length) return answer(about + (q.range ? T('Nothing is due {when}.', { when: q.range.label.toLocaleLowerCase(lang === 'tr' ? 'tr' : 'en') }) : T('Nothing is due.')));
      return answer(q.range ? `${about}${q.range.label}: ${T(list.length === 1 ? '1 thing due' : '{n} things due', { n: list.length })}.` : T('{title} is next: {day}.', { title: list[0].title, day: formatDue(list[0], now, lang) }), list.slice(0, 12).map(itemSource));
    }
    case 'overdue': {
      const list = open.filter((i) => due(i) && due(i)! < now);
      return list.length ? answer(about + T(list.length === 1 ? '1 thing is from earlier. No rush, pick it up when you can.' : '{n} things are from earlier. Pick one to start with.', { n: list.length }), list.map(itemSource)) : answer(about + T('Nothing is overdue.'));
    }
    case 'waiting': {
      const list = open.filter((i) => i.status === 'waiting');
      return list.length ? answer(T(list.length === 1 ? 'You’re waiting for 1 thing.' : 'You’re waiting for {n} things.', { n: list.length }), list.map(itemSource)) : answer(T('You’re not waiting for anything.'));
    }
    case 'finished': {
      const r = q.range ?? { from: startOfWeek(today), to: today, label: T('This week'), one: false };
      const from = q.range?.label === T('This week') ? startOfWeek(today) : r.from;
      const list = inCourse(data.items.filter((i) => i.status === 'done' && i.completed_at && startOfDay(new Date(i.completed_at)) >= from && startOfDay(new Date(i.completed_at)) <= r.to), (i) => i.course);
      return answer(list.length ? `${about}${r.label}: ${T(list.length === 1 ? 'you finished 1 thing. Well done.' : 'you finished {n} things. Well done.', { n: list.length })}` : `${about}${r.label}: ${T('nothing finished yet, and that’s fine.')}`, list.map(itemSource));
    }

    case 'starred': {
      let list = q.course ? data.starred.filter((s) => s.course_id === q.course!.id) : data.starred;
      if (q.week) {
        const files = new Set(data.files.filter((f) => f.topic_id && weekOf(data.topics.find((x) => x.id === f.topic_id)?.title ?? '') === q.week).map((f) => `course_file:${f.id}`));
        list = list.filter((s) => files.has(s.file_ref) || new RegExp(`\\b(week|hafta)\\s*0*${q.week}\\b`).test(fold(s.file_name)));
      } else if (q.range) list = list.filter((s) => { const d = startOfDay(new Date(s.created_at)); return d >= (q.range!.label === T('This week') ? startOfWeek(today) : q.range!.from) && d <= q.range!.to; });
      const place = q.week ? T('Week {n}', { n: q.week }) : (q.range?.label ?? '');
      if (!list.length) return answer(about + (place ? T('{when}: nothing starred.', { when: place }) : T('Nothing starred yet.')));
      return answer(`${about}${place ? `${place}: ` : ''}${T(list.length === 1 ? '1 starred line.' : '{n} starred lines.', { n: list.length })}`,
        list.slice(0, 12).map((s) => ({ kind: 'star', id: s.id, label: s.quote.length > 110 ? `${s.quote.slice(0, 108).trimEnd()}…` : s.quote, detail: [s.course_name, s.file_name].filter(Boolean).join(' · ') })));
    }

    case 'files': {
      const weekFor = (c: Course) => q.week ?? (q.range ? weekOfTerm(c, q.range.from) : null);
      const list = data.files.filter((f) => {
        const c = data.courses.find((x) => x.id === f.course_id);
        if (!c || (q.course && c.id !== q.course.id)) return false;
        if (!q.week && !q.range) return Boolean(q.course);
        const w = weekFor(c);
        return w !== null && weekOf(data.topics.find((x) => x.id === f.topic_id)?.title ?? '') === w;
      });
      if (!q.week && !q.range && !q.course) return unsure(T('Which course or week do you mean?'));
      const place = q.week ? T('Week {n}', { n: q.week }) : (q.range?.label ?? '');
      if (!list.length) return answer(about + T('No files there yet.'), q.course ? [{ kind: 'course', courseId: q.course.id, tab: 'library', label: q.course.name, detail: T('Library') }] : []);
      return answer(`${about}${place ? `${place}: ` : ''}${T(list.length === 1 ? '1 file.' : '{n} files.', { n: list.length })}`,
        list.slice(0, 15).map((f) => ({ kind: 'file', id: f.id, label: f.original_name, detail: data.courses.find((c) => c.id === f.course_id)?.name ?? '' })));
    }

    case 'topics': {
      let course = q.course;
      if (!course) {
        const exam = open.map((i) => ({ i, k: examKind(i, data.categoriesById.get(i.category_id)), d: due(i) })).filter((e) => e.k && e.d && e.d >= now && e.i.course).sort((a, b) => a.d!.getTime() - b.d!.getTime())[0];
        course = data.courses.find((c) => c.name === exam?.i.course) ?? null;
      }
      if (!course) return unsure(T('Which course do you mean?'));
      const own = data.topics.filter((x) => x.course_id === course!.id);
      const w = q.week ?? (q.range ? weekOfTerm(course, q.range.from) : null);
      if (w) {
        const topic = own.filter((x) => weekOf(x.title) === w);
        return topic.length ? answer(`${course.name}: ${topic.map((x) => x.title).join(', ')}`, [{ kind: 'course', courseId: course.id, tab: 'topics', label: course.name, detail: T('Topics') }]) : answer(T('{course} has no topic for week {n}.', { course: course.name, n: w }));
      }
      if (!own.length) return answer(T('{course} has no topics yet.', { course: course.name }), [{ kind: 'course', courseId: course.id, tab: 'topics', label: course.name, detail: T('Topics') }]);
      const done = own.filter((x) => x.status === 'done').length;
      const next = own.filter((x) => x.status !== 'done').slice(0, 5).map((x) => x.title);
      return answer(`${T('{course}: {done} of {n} topics done.', { course: course.name, done, n: own.length })}${next.length ? `\n${T('Next up: {list}', { list: next.join(', ') })}` : ''}`,
        [{ kind: 'course', courseId: course.id, tab: 'topics', label: course.name, detail: T('Topics') }]);
    }

    case 'grade': {
      const courses = data.courses.filter((c) => (!q.course || c.id === q.course.id) && data.grades.some((g) => g.course_id === c.id));
      if (!courses.length) return answer(T('No grades to work with yet. Open a course and its Grades tab to add them.'), q.course ? [{ kind: 'course', courseId: q.course.id, tab: 'grades', label: q.course.name, detail: T('Grades') }] : []);
      const goal = typeof q.target === 'number' ? q.target : typeof q.target === 'string' ? data.scale.find((x) => x.letter === q.target)?.from : undefined;
      const pass = data.scale.find((x) => x.letter === 'DD')?.from ?? 60;
      const lines = courses.map((c) => {
        const parts = data.grades.filter((g) => g.course_id === c.id);
        const st = gradeState(parts);
        const want = goal ?? pass;
        const need = neededFor(parts, want);
        if (need === null) return T('{course}: everything is graded, {total} in total ({letter}).', { course: c.name, total: num(st.earned, lang), letter: letterFor(st.earned, data.scale) });
        const rest = parts.filter((p) => p.score === null);
        const on = rest.length === 1 ? rest[0].name : T('what’s left');
        const name = `${num(want, lang)}${typeof q.target === 'string' ? ` (${q.target})` : goal === undefined ? ` (${T('to pass')})` : ''}`;
        return need <= 0 ? T('{course}: you already have {goal}.', { course: c.name, goal: name })
          : need > 100 ? T('{course}: {goal} is out of reach; the most you can still get is {best}.', { course: c.name, goal: name, best: num(st.best, lang) })
          : T('{course}: {need} on {part} for {goal}.', { course: c.name, need: num(Math.ceil(need * 10) / 10, lang), part: on, goal: name });
      });
      return answer(lines.join('\n'), courses.map((c) => ({ kind: 'course', courseId: c.id, tab: 'grades', label: c.name, detail: T('Grades') })));
    }

    case 'lecturer': {
      const list = data.courses.filter((c) => (!q.course || c.id === q.course.id) && c.instructor);
      if (!list.length) return answer(q.course ? T('No lecturer saved for {course}.', { course: q.course.name }) : T('No lecturers saved yet.'));
      return answer(list.map((c) => `${c.name}: ${c.instructor}`).join('\n'), list.map((c) => ({ kind: 'course', courseId: c.id, tab: 'topics', label: c.name, detail: c.title })));
    }
    case 'week': {
      const c = q.course ?? data.courses.find((x) => weekOfTerm(x, now) !== null);
      const n = c && weekOfTerm(c, now);
      return n ? answer(T('It’s week {n} of the semester.', { n })) : answer(T('I don’t know when the semester started. Add the dates when you edit a course, or add the academic calendar.'));
    }

    case 'holiday': return eventAnswer('holiday', '{title}: {day}, {when}.', '{title}, until {day}.', 'No more holidays in the calendar.');
    case 'withdrawal': return eventAnswer('withdrawal', '{title} starts {day}, {when}.', '{title} is open until {day}.', 'The withdrawal period is over, or isn’t in the calendar.');
    case 'add_drop': return eventAnswer('add_drop', '{title} starts {day}, {when}.', '{title} is open until {day}.', 'Add/drop is over, or isn’t in the calendar.');
    case 'term_end': return eventAnswer('term_end', '{title}: {day}, {when}.', '{title}, until {day}.', 'The last day of classes isn’t in the calendar.');
    case 'term_start': return eventAnswer('term_start', '{title}: {day}, {when}.', '{title}, until {day}.', 'The next first day of classes isn’t in the calendar.');
    case 'finals_week': return eventAnswer('finals', '{title} start {day}, {when}.', '{title}, until {day}.', 'The finals aren’t in the calendar.');
    case 'midterm_week': return eventAnswer('midterms', '{title} start {day}, {when}.', '{title}, until {day}.', 'The midterms aren’t in the calendar.');
  }
}

const num = (n: number, lang: Language) => new Intl.NumberFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { maximumFractionDigits: 1 }).format(n);
