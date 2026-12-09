export function reportServerError(error: unknown, input: {
  correlationId: string;
  operation: string;
}): void {
  console.error({
    event: 'server_operation_failed',
    correlation_id: input.correlationId,
    operation: input.operation,
    error_type: error instanceof TypeError ? 'TypeError' : error instanceof RangeError ? 'RangeError' : error instanceof Error ? 'Error' : 'unknown',
  });
}
