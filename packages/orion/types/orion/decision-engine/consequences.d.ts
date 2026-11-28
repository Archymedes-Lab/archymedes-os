/** Days from now until something happens (a range when the person gave one: "2 to 3 months" → 60–90). */
export interface Span {
    minDays: number;
    maxDays: number;
}
export interface Deadline extends Span {
    label: string;
}
export type TimingIssue = 
/** The option takes effect after the deadline: `minDays`–`maxDays` late. `certain` when even its earliest start is late. */
{
    kind: "gap";
    deadline: string;
    minDays: number;
    maxDays: number;
    certain: boolean;
}
/** In time, but only just: `minDays`–`maxDays` left before the deadline once it takes effect, under half the time there is. */
 | {
    kind: "tight";
    deadline: string;
    minDays: number;
    maxDays: number;
};
/**
 * An option's lead time against each deadline, soonest deadline first. Late: its latest start is after the deadline's
 * earliest date. Tight: on time, but what is left after it starts is under half of the time until the deadline.
 */
export declare function timing(lead: Span | null | undefined, deadlines: readonly Deadline[]): TimingIssue[];
export interface MoneyFact {
    monthly: number;
    margin: number;
    /** Monthly cost as a share of the margin (Infinity when there is no margin to spend). */
    share: number;
    /** How much a month would have to come from reserves; 0 when it fits within the margin. */
    overBy: number;
}
/** A recurring cost against the monthly margin (revenue minus costs), when both are known. A zero cost says nothing. */
export declare function money(monthly: number | null | undefined, margin: number | null | undefined): MoneyFact | null;
export interface OptionFacts {
    id: string;
    lead?: Span | null;
    monthlyCost?: number | null;
    generated?: boolean;
}
export interface Consequence {
    id: string;
    timing: TimingIssue[];
    money: MoneyFact | null;
}
/** Every option's timing issues and cost against the margin. Options with no stated facts come back empty. */
export declare function consequences(options: readonly OptionFacts[], deadlines?: readonly Deadline[], margin?: number | null): Consequence[];
export interface Bridge {
    slowId: string;
    fastId: string;
    deadline: string;
}
/**
 * Where one option misses a deadline and another can be in place before it, the quick one can bridge until the slow
 * one is ready. One bridge per slow option, for its soonest missed deadline. The bridge is one of the person's own
 * options (never a suggestion such as doing nothing), the best ranked of those that make the deadline when `ranked`
 * gives the order, else the quickest.
 */
export declare function bridges(options: readonly OptionFacts[], deadlines: readonly Deadline[], ranked?: readonly string[]): Bridge[];
/** Days as the largest whole unit that reads naturally: under 3 weeks in days, under 3 months in weeks, else months. */
export declare function durationUnit(days: number): {
    unit: "day" | "week" | "month";
    n: number;
};
