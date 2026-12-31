class ManualDecimal {
  constructor(private readonly value: string) {}

  toString(): string {
    return this.value;
  }
}

export function runManualBaselineT4() {
  const sqlAmount = new ManualDecimal("10.25");
  const mongoAmount = new ManualDecimal("10.25");
  const neo4jAmount = new ManualDecimal("10.25");

  return {
    mongodb: mongoAmount.toString(),
    neo4j: neo4jAmount.toString(),
    sql: sqlAmount.toString(),
  };
}
