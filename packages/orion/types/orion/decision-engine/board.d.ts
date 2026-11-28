export type Level = 1 | 2 | 3 | 4 | 5;
/** Who set a score: the person, the AI's proposal, or a placeholder because nothing proposed one yet. */
export type Origin = "user" | "ai" | "default";
export interface Score {
    value: Level;
    origin: Origin;
}
export type Quadrant = "act" | "invest" | "contain" | "drop";
export declare const QUADRANTS: Quadrant[];
export interface Goal {
    id: string;
    title: string; /** How the team will know it moved, e.g. "3 signed pilots". */
    metric?: string;
    ownerId?: string | null;
}
export interface Member {
    id: string;
    name: string;
    /** What they do, in their own words; delegation suggestions match it against task titles. */
    role?: string;
    /** Hours a week they can give to the board's work; enables the overload check. */
    hoursPerWeek?: number | null;
    /** Linked ORION account (server side only ever compares it, never shows it). */
    accountId?: string | null;
    access: "owner" | "editor";
}
export interface TimeLog {
    at: number;
    minutes: number;
    quadrant: Quadrant;
    by?: string | null;
}
export interface Task {
    id: string;
    title: string;
    notes?: string;
    impact: Score;
    effort: Score;
    urgency: Score;
    goalId?: string | null;
    /** YYYY-MM-DD. */
    due?: string | null;
    /** A short label for the cause of an urgency ("invoicing errors"); repeated themes become a recurring urgency. */
    theme?: string | null;
    assignee?: string | null;
    status: "open" | "done" | "dropped";
    createdAt: number;
    closedAt?: number | null;
    postponed: number;
    /** What the person says is blocking it, when asked. */
    blocker?: string | null;
    /** The AI's one-line reason for its proposal. */
    why?: string | null;
    /** Where it came from: a recurring urgency, a step of a bigger task, or an ORION decision. */
    from?: {
        kind: "recurring";
        theme: string;
    } | {
        kind: "step";
        parentId: string;
    } | {
        kind: "decision";
        ref: string;
    } | null;
    log: TimeLog[];
}
export interface Board {
    id: string;
    name: string;
    kind: "personal" | "team";
    goals: Goal[];
    members: Member[];
    tasks: Task[];
    /** Share of logged time the board aims to spend on Invest, 0–100. */
    investTarget: number;
    version: number;
    updatedAt: number;
}
export declare const LIMITS: {
    readonly goals: 5;
    readonly members: 50;
    readonly tasks: 400;
    readonly logPerTask: 200;
    readonly title: 120;
    readonly notes: 600;
};
/** Done and dropped tasks stay this long, so recurring urgencies and the weekly Invest share have history. */
export declare const KEEP_CLOSED_MS: number;
export declare const DAY = 86400000;
export declare const RECURRING_WINDOW_MS: number;
export declare const RECURRING_MIN = 3;
export declare const POSTPONED_MIN = 3;
/** Typical hours per effort level (the anchors: under an hour · a few hours · one or two days · several days · over a week). */
export declare const EFFORT_HOURS: Record<Level, number>;
export declare const isUrgent: (t: Pick<Task, "urgency">) => boolean;
/** Why a task is high leverage, or null when it is not. */
export declare function leverageBy(t: Pick<Task, "impact" | "effort">): "impact" | "quick_win" | null;
export declare function quadrant(t: Pick<Task, "impact" | "effort" | "urgency">): Quadrant;
export declare const ratio: (t: Pick<Task, "impact" | "effort">) => number;
/** Impact ÷ effort, highest first; then the nearest deadline (none last); then the oldest. Stable for equal tasks. */
export declare function compareTasks(a: Task, b: Task): number;
/** The structured reason for a placement; the interface turns it into one sentence. */
export interface Placement {
    quadrant: Quadrant;
    urgent: boolean;
    leverage: "impact" | "quick_win" | null;
    impact: Level;
    effort: Level;
    urgency: Level;
    goal: Goal | null;
    /** Which way a one-point change would move it, so the sentence can say how close to the line it is. */
    edge: {
        urgency: boolean;
        impact: boolean;
        effort: boolean;
    };
}
export declare function placement(t: Task, goals?: Goal[]): Placement;
/** Whole calendar days from `today` to `due` (negative when overdue). */
export declare const daysUntil: (due: string, today: string) => number;
/** What a deadline alone says about urgency, on the urgency anchors: today or overdue 5, this week 4, this month 3. */
export declare function urgencyFromDue(due: string | null | undefined, today: string): Level;
/** A task with its urgency as of `today`: raised to what its deadline says unless the person set it themselves. */
export declare function deadlineUrgency<T extends Pick<Task, "urgency" | "due">>(t: T, today: string): T;
/** Every task as of `today` (see deadlineUrgency). Returns the same board when nothing changed, so memos hold. */
export declare function withDeadlines<B extends Pick<Board, "tasks">>(board: B, today: string): B;
/** Urgent low-payoff work outnumbering the work that moves the goals, with the best waiting high-leverage task. */
export declare function urgencyTrap(tasks: Task[]): {
    contain: Task[];
    waiting: Task | null;
} | null;
/** Five or more placed tasks with at least 60% of them urgent: urgency no longer tells them apart. */
export declare function allUrgent(tasks: Task[]): {
    urgent: number;
    total: number;
} | null;
export declare const isOpen: (t: Task) => boolean;
/** Open tasks per quadrant, each in its order. */
export declare function arrange(tasks: Task[]): Record<Quadrant, Task[]>;
/** A crude English stem, so "invoice", "invoices" and "invoicing" meet; other scripts pass through. */
export declare function stem(w: string): string;
/** Content words of a title, lower-cased and stemmed, numbers and stop words removed. */
export declare function words(text: string): string[];
export declare const normalTheme: (theme: string) => string;
export interface Recurring {
    theme: string;
    tasks: Task[];
    /** Logged hours, or the effort anchors where nothing was logged. */
    hours: number;
    estimated: boolean;
    /** An open task already fixing the cause. */
    fix: Task | null;
}
/**
 * Urgencies that came back: urgent tasks created in the last 30 days, grouped by their theme (set by the AI or the
 * person), or, without one, by titles that share most of their words. Three or more in a group is a pattern.
 */
export declare function recurring(board: Pick<Board, "tasks">, now: number): Recurring[];
/** Monday 00:00 (UTC) of the week holding `now`. Boards are small teams in one place; UTC weeks keep server and browser equal. */
export declare function weekStart(now: number): number;
export interface InvestShare {
    minutes: number;
    invest: number;
    share: number;
    target: number;
    byQuadrant: Record<Quadrant, number>;
}
/** How this week's logged time split across the quadrants, and the Invest share against the board's target. */
export declare function investShare(board: Pick<Board, "tasks" | "investTarget">, now: number, memberId?: string | null): InvestShare;
/** High-leverage work that keeps slipping, most postponed first. */
export declare const slipping: (tasks: Task[]) => Task[];
/** "If everything is rated 5, nothing is prioritized": which score most open tasks share at the top, if any. */
export declare function inflated(tasks: Task[]): {
    score: "impact" | "urgency";
    share: number;
} | null;
/** Hours of open work assigned to each member (effort anchors), against their weekly hours. */
export declare function load(board: Pick<Board, "tasks" | "members">): {
    member: Member;
    hours: number;
    over: boolean;
}[];
/**
 * Who could take a Contain task: someone other than the person asking, whose role shares words with the task,
 * else the one with the most spare hours. Null on a board of one, where the advice becomes "automate or simplify".
 */
export declare function delegateTo(board: Pick<Board, "tasks" | "members">, task: Task, self?: string | null): {
    member: Member;
    because: "role" | "capacity";
} | null;
/** Progress per goal: open high-leverage tasks pointing at it, and tasks done for it this week. */
export declare function goalProgress(board: Pick<Board, "tasks" | "goals">, now: number): {
    goal: Goal;
    open: number;
    leverage: number;
    doneThisWeek: number;
}[];
/** Open tasks that point at no goal while goals exist: their impact cannot be anchored. */
export declare const unanchored: (board: Pick<Board, "tasks" | "goals">) => Task[];
export type TaskPatch = Partial<Pick<Task, "title" | "notes" | "impact" | "effort" | "urgency" | "goalId" | "due" | "theme" | "assignee" | "blocker" | "why">>;
export type Op = {
    op: "task.add";
    task: Omit<Task, "status" | "createdAt" | "postponed" | "log" | "closedAt"> & Partial<Pick<Task, "postponed">>;
} | {
    op: "task.update";
    id: string;
    patch: TaskPatch;
} | {
    op: "task.done";
    id: string;
    minutes?: number;
} | {
    op: "task.reopen";
    id: string;
} | {
    op: "task.drop";
    id: string;
} | {
    op: "task.postpone";
    id: string;
} | {
    op: "task.log";
    id: string;
    minutes: number;
} | {
    op: "task.remove";
    id: string;
} | {
    op: "goals.set";
    goals: Goal[];
} | {
    op: "member.add";
    member: Omit<Member, "access" | "accountId">;
} | {
    op: "member.update";
    id: string;
    patch: Partial<Pick<Member, "name" | "role" | "hoursPerWeek">>;
} | {
    op: "member.remove";
    id: string;
} | {
    op: "board.set";
    name?: string;
    investTarget?: number;
};
export declare class OpError extends Error {
    readonly code: "not_found" | "limit" | "forbidden" | "invalid";
    constructor(code: "not_found" | "limit" | "forbidden" | "invalid", message: string);
}
export interface OpContext {
    now: number;
    /** The member acting, for time logs and permission checks; null on a personal board kept on one device. */
    actor?: string | null;
}
export declare function dayNumber(date: string): number;
export declare function dateOf(days: number): string;
/** Applies one operation, returning a new board. Throws OpError when it cannot apply. */
export declare function apply(board: Board, op: Op, ctx: OpContext): Board;
/** Applies operations in order; one that cannot apply (a task someone else just removed) is skipped, not fatal. */
export declare function applyAll(board: Board, ops: Op[], ctx: OpContext): {
    board: Board;
    skipped: {
        index: number;
        code: OpError["code"];
    }[];
};
/** Closed tasks older than 90 days leave the board. */
export declare function prune(board: Board, now: number): Board;
export declare function emptyBoard(id: string, name: string, kind: Board["kind"], now: number, owner?: Omit<Member, "access">): Board;
