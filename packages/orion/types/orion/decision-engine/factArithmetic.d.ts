export interface QuantityEvidence {
    amount: string;
    quote: string;
}
export interface MoneyEvidence extends QuantityEvidence {
    currency: string;
    period: 'hour' | 'month' | 'year';
}
export interface CostBasis {
    rate: MoneyEvidence;
    hoursPerMonth: QuantityEvidence | null;
}
export interface MarginBasis {
    revenue: MoneyEvidence;
    expenses: MoneyEvidence;
}
/** Return null when the units, currency, period or source cannot be verified. */
export declare function monthlyCostFromBasis(basis: CostBasis, source: string): {
    amount: number;
    currency: string;
} | null;
export declare function monthlyMarginFromBasis(basis: MarginBasis, source: string): {
    amount: number;
    currency: string;
} | null;
