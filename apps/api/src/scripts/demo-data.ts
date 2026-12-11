/**
 * Loads a demo school: three terms (closed, open, draft), six subjects, four teachers, 24
 * students, courses with grading schemes, activities and grades. Dates are relative to today so
 * the dashboards always have recent grades and upcoming deadlines. Everything is deterministic
 * (seeded pseudo-random numbers), and the closed term is closed through the real TermsService,
 * so its final grades are computed exactly like in production.
 *
 * Run it with `npm run db:seed` (see seed.ts); it refuses to run twice on the same database.
 */
import { hash } from "@node-rs/argon2";
import type { PrismaClient } from "../lib/prisma.js";
import { SettingsService } from "../modules/settings/settings.js";
import { TermsService } from "../modules/terms/terms.js";

const DAY = 86_400_000;
export const DEMO_DOMAIN = "edutrack.demo";

/** mulberry32: small, fast, deterministic. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const TEACHERS = [
  { key: "carlos", name: "Carlos Rojas", department: "Systems Engineering" },
  { key: "maria", name: "María Fernanda Díaz", department: "Mathematics" },
  { key: "andres", name: "Andrés Pineda", department: "Physics" },
  { key: "sofia", name: "Sofía Herrera", department: "Humanities" },
] as const;

// Ability drives each student's typical score; Mateo struggles (the "at risk" demo case).
const STUDENTS: [key: string, name: string, ability: number][] = [
  ["valentina", "Valentina Ríos", 0.9],
  ["mateo", "Mateo Vargas", 0.42],
  ["isabella", "Isabella Gómez", 0.86],
  ["santiago", "Santiago Castro", 0.74],
  ["camila", "Camila Ortiz", 0.81],
  ["samuel", "Samuel Morales", 0.63],
  ["lucia", "Lucía Jiménez", 0.95],
  ["daniel", "Daniel Ruiz", 0.7],
  ["mariana", "Mariana López", 0.77],
  ["nicolas", "Nicolás Torres", 0.58],
  ["gabriela", "Gabriela Sánchez", 0.88],
  ["sebastian", "Sebastián Ramírez", 0.67],
  ["sara", "Sara Medina", 0.83],
  ["tomas", "Tomás Herrera", 0.52],
  ["antonella", "Antonella Silva", 0.91],
  ["emiliano", "Emiliano Reyes", 0.61],
  ["paula", "Paula Cárdenas", 0.79],
  ["joaquin", "Joaquín Mendoza", 0.72],
  ["renata", "Renata Aguilar", 0.85],
  ["martin", "Martín Navarro", 0.66],
  ["julieta", "Julieta Peña", 0.75],
  ["felipe", "Felipe Guerrero", 0.55],
  ["victoria", "Victoria Rincón", 0.93],
  ["david", "David Osorio", 0.69],
];

const SUBJECTS = [
  { code: "CS101", name: "Introduction to Programming", credits: 4, teacher: "carlos" },
  { code: "CS201", name: "Data Structures", credits: 4, teacher: "carlos" },
  { code: "MA101", name: "Calculus I", credits: 4, teacher: "maria" },
  { code: "MA201", name: "Linear Algebra", credits: 3, teacher: "maria" },
  { code: "PH101", name: "Physics I", credits: 4, teacher: "andres" },
  { code: "HU101", name: "Academic Writing", credits: 2, teacher: "sofia" },
] as const;

type SubjectCode = (typeof SUBJECTS)[number]["code"];

/** Scheme weights (basis points) per subject family. */
const SCHEMES: Record<"CS" | "MA" | "PH" | "HU", [string, number][]> = {
  CS: [
    ["Exams", 4000],
    ["Assignments", 4000],
    ["Quizzes", 2000],
  ],
  MA: [
    ["Exams", 6000],
    ["Assignments", 2500],
    ["Quizzes", 1500],
  ],
  PH: [
    ["Exams", 5000],
    ["Assignments", 3000],
    ["Quizzes", 2000],
  ],
  HU: [
    ["Exams", 3000],
    ["Assignments", 5000],
    ["Quizzes", 2000],
  ],
};

/**
 * Activities relative to the term's "today" (days). In the open term: work in the past is
 * graded (the most recent assignment is graded but not yet released), Quiz 2 is due within the
 * week, the final is ahead and the project proposal is still a draft.
 */
const ACTIVITIES: { title: string; category: string; max: number; due: number; draft?: boolean }[] =
  [
    { title: "Quiz 1", category: "Quizzes", max: 20, due: -50 },
    { title: "Assignment 1", category: "Assignments", max: 50, due: -38 },
    { title: "Midterm exam", category: "Exams", max: 100, due: -24 },
    { title: "Assignment 2", category: "Assignments", max: 50, due: -6 },
    { title: "Quiz 2", category: "Quizzes", max: 20, due: 5 },
    { title: "Final exam", category: "Exams", max: 100, due: 40 },
    { title: "Project proposal", category: "Assignments", max: 30, due: 20, draft: true },
  ];

export const demoEmail = (key: string) => `${key}@${DEMO_DOMAIN}`;

/** Half-year index (year * 2 + 0 or 1) of a date, and the "2026-1" style name of an index. */
const halfOf = (date: Date) => date.getUTCFullYear() * 2 + (date.getUTCMonth() < 6 ? 0 : 1);
const halfName = (half: number) => `${Math.floor(half / 2)}-${(half % 2) + 1}`;

/** Deadlines at 17:00 UTC (midday in the Americas). */
function dueTime(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 17, 0));
}

function dateOnly(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export async function seed(
  prisma: PrismaClient,
  password: string,
  now = new Date(),
): Promise<void> {
  if (await prisma.user.findUnique({ where: { email: demoEmail("admin") } })) {
    throw new Error("The demo data is already loaded");
  }
  const rand = random(20_260_211);
  const passwordHash = await hash(password);
  const activatedAt = new Date(now.getTime() - 120 * DAY);

  await prisma.settings.update({
    where: { id: 1 },
    data: { institutionName: "EduTrack Demo University" },
  });

  await prisma.user.create({
    data: {
      email: demoEmail("admin"),
      name: "Laura Méndez",
      role: "ADMIN",
      passwordHash,
      activatedAt,
    },
  });
  const teachers = new Map<string, string>();
  for (const t of TEACHERS) {
    const user = await prisma.user.create({
      data: {
        email: demoEmail(t.key),
        name: t.name,
        role: "TEACHER",
        department: t.department,
        passwordHash,
        activatedAt,
      },
    });
    teachers.set(t.key, user.id);
  }
  const students: { id: string; key: string; ability: number }[] = [];
  for (const [index, [key, name, ability]] of STUDENTS.entries()) {
    const user = await prisma.user.create({
      data: {
        email: demoEmail(key),
        name,
        role: "STUDENT",
        studentCode: `U${now.getUTCFullYear()}-${String(index + 1).padStart(3, "0")}`,
        passwordHash,
        activatedAt,
      },
    });
    students.push({ id: user.id, key, ability });
  }
  // One account an administrator created but nobody has activated yet.
  await prisma.user.create({
    data: {
      email: demoEmail("new.student"),
      name: "Pending Student",
      role: "STUDENT",
      studentCode: "U-PENDING",
    },
  });

  const subjects = new Map<SubjectCode, string>();
  for (const s of SUBJECTS) {
    const row = await prisma.subject.create({
      data: {
        code: s.code,
        name: s.name,
        credits: s.credits,
        description: `${s.name} (${s.credits} credits).`,
      },
    });
    subjects.set(s.code, row.id);
  }

  // The open term runs from 10 weeks ago to 7 weeks ahead; the closed one ends before it.
  const openStart = dateOnly(new Date(now.getTime() - 70 * DAY));
  const openEnd = dateOnly(new Date(now.getTime() + 50 * DAY));
  const closedStart = dateOnly(new Date(openStart.getTime() - 150 * DAY));
  const closedEnd = dateOnly(new Date(openStart.getTime() - 20 * DAY));
  const draftStart = dateOnly(new Date(openEnd.getTime() + 30 * DAY));
  const draftEnd = dateOnly(new Date(draftStart.getTime() + 130 * DAY));

  // Names follow the half-year of today: the closed term is the previous one, the draft the next.
  const half = halfOf(now);
  const closedTerm = await prisma.term.create({
    data: { name: halfName(half - 1), startsOn: closedStart, endsOn: closedEnd, status: "OPEN" },
  });
  const openTerm = await prisma.term.create({
    data: { name: halfName(half), startsOn: openStart, endsOn: openEnd, status: "OPEN" },
  });
  const draftTerm = await prisma.term.create({
    data: { name: halfName(half + 1), startsOn: draftStart, endsOn: draftEnd },
  });

  /** Creates a course with its scheme, activities, enrollments and grades. */
  async function course(options: {
    code: SubjectCode;
    termId: string;
    section?: string;
    capacity: number;
    roster: typeof students;
    /** "Today" for this course's timeline. */
    today: Date;
    closed: boolean;
  }): Promise<void> {
    const subject = SUBJECTS.find((s) => s.code === options.code);
    /* c8 ignore next */
    if (!subject) throw new Error(`unknown subject ${options.code}`);
    const teacherId = teachers.get(subject.teacher) as string;
    const created = await prisma.course.create({
      data: {
        subjectId: subjects.get(options.code) as string,
        termId: options.termId,
        teacherId,
        section: options.section ?? "A",
        capacity: options.capacity,
      },
    });
    const family = options.code.slice(0, 2) as keyof typeof SCHEMES;
    const categories = new Map<string, string>();
    for (const [position, [name, weight]] of SCHEMES[family].entries()) {
      const category = await prisma.gradeCategory.create({
        data: { courseId: created.id, name, weight, position },
      });
      categories.set(name, category.id);
    }
    const enrollments = [];
    for (const student of options.roster) {
      enrollments.push({
        student,
        enrollment: await prisma.enrollment.create({
          data: {
            courseId: created.id,
            studentId: student.id,
            enrolledAt: new Date(options.today.getTime() - 75 * DAY),
          },
        }),
      });
    }

    for (const template of ACTIVITIES) {
      // Closed terms have no drafts and every activity is in the past.
      if (options.closed && template.draft) continue;
      const due = dueTime(
        new Date(
          options.today.getTime() + (options.closed ? template.due - 45 : template.due) * DAY,
        ),
      );
      const past = due < options.today;
      const graded = options.closed || past;
      const released = options.closed || (past && template.title !== "Assignment 2");
      const activity = await prisma.activity.create({
        data: {
          courseId: created.id,
          categoryId: categories.get(template.category) as string,
          title: template.title,
          description: `${template.title} of ${subject.name}.`,
          dueAt: due,
          maxPoints: template.max * 100,
          status: template.draft ? "DRAFT" : "PUBLISHED",
          gradesReleasedAt: released ? new Date(due.getTime() + 3 * DAY) : null,
        },
      });
      if (!graded) continue;
      const rows = [];
      for (const [index, { student, enrollment }] of enrollments.entries()) {
        // A couple of late submissions on the newest assignment are still ungraded.
        if (!options.closed && template.title === "Assignment 2" && index >= enrollments.length - 2)
          continue;
        const excused = template.title === "Quiz 1" && student.key === "daniel";
        const noise = (rand() - 0.5) * 0.3;
        const ratio = Math.min(1, Math.max(0, student.ability + noise));
        rows.push({
          courseId: created.id,
          activityId: activity.id,
          enrollmentId: enrollment.id,
          points: excused ? null : Math.round(ratio * template.max * 2) * 50,
          excused,
          feedback: ratio < 0.5 ? "Let's review this together during office hours." : null,
          gradedById: teacherId,
          updatedAt: new Date(due.getTime() + 2 * DAY),
        });
      }
      await prisma.grade.createMany({ data: rows });
      await prisma.gradeAudit.createMany({
        data: rows.map((row) => ({
          courseId: row.courseId,
          activityId: row.activityId,
          enrollmentId: row.enrollmentId,
          oldPoints: null,
          newPoints: row.points,
          oldExcused: null,
          newExcused: row.excused,
          changedById: teacherId,
          changedAt: row.updatedAt,
        })),
      });
    }
  }

  const closedToday = new Date(closedEnd.getTime() - 5 * DAY);
  const take = (from: number, count: number) => students.slice(from, from + count);
  await course({
    code: "CS101",
    termId: closedTerm.id,
    capacity: 30,
    roster: take(0, 20),
    today: closedToday,
    closed: true,
  });
  await course({
    code: "MA101",
    termId: closedTerm.id,
    capacity: 30,
    roster: take(0, 18),
    today: closedToday,
    closed: true,
  });
  await course({
    code: "HU101",
    termId: closedTerm.id,
    capacity: 25,
    roster: take(4, 16),
    today: closedToday,
    closed: true,
  });

  await course({
    code: "CS201",
    termId: openTerm.id,
    capacity: 25,
    roster: take(0, 18),
    today: now,
    closed: false,
  });
  await course({
    code: "MA201",
    termId: openTerm.id,
    capacity: 25,
    roster: take(0, 16),
    today: now,
    closed: false,
  });
  await course({
    code: "PH101",
    termId: openTerm.id,
    capacity: 20,
    roster: take(2, 19),
    today: now,
    closed: false,
  });
  await course({
    code: "HU101",
    termId: openTerm.id,
    section: "B",
    capacity: 20,
    roster: take(6, 12),
    today: now,
    closed: false,
  });
  // A second section of an introductory course for students who joined this term.
  await course({
    code: "CS101",
    termId: openTerm.id,
    capacity: 30,
    roster: take(18, 6),
    today: now,
    closed: false,
  });

  // The upcoming term is being set up: one course, a few early enrollments, no activities.
  const next = await prisma.course.create({
    data: {
      subjectId: subjects.get("CS201") as string,
      termId: draftTerm.id,
      teacherId: teachers.get("carlos") as string,
      section: "B",
      capacity: 25,
    },
  });
  for (const student of take(18, 4)) {
    await prisma.enrollment.create({ data: { courseId: next.id, studentId: student.id } });
  }

  // Close the past term exactly as an administrator would.
  await new TermsService(prisma, new SettingsService(prisma)).close(closedTerm.id);
  await prisma.term.update({
    where: { id: closedTerm.id },
    data: { closedAt: new Date(closedEnd.getTime() + 7 * DAY) },
  });
}
