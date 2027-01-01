/** Plain values to and from the form DynamoDB keeps them in, for the rows the test system's seed writes. */
type Attr = Record<string, any>;
const to = (v: unknown): Attr => v === null ? { NULL: true } : typeof v === 'string' ? { S: v } : typeof v === 'number' ? { N: String(v) } : typeof v === 'boolean' ? { BOOL: v } : Array.isArray(v) ? { L: v.map(to) } : { M: marshall(v as Record<string, unknown>) };
const from = (a: Attr): unknown => ('S' in a ? a['S'] : 'N' in a ? Number(a['N']) : 'BOOL' in a ? a['BOOL'] : 'NULL' in a ? null : 'L' in a ? a['L'].map(from) : 'SS' in a ? a['SS'] : unmarshall(a['M']));
export const marshall = (o: Record<string, unknown>): Attr => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, to(v)]));
export const unmarshall = (o: Attr): Record<string, unknown> => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, from(v)]));
