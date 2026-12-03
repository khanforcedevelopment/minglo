import { type PipeTransform } from '@nestjs/common';
import { type z, fieldErrors } from '@minglo/validation';
import { Errors } from './app-error';

/** Validates and parses a request body with a shared zod schema. */
export class ZodBody<S extends z.ZodType> implements PipeTransform<unknown, z.infer<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.infer<S> {
    const result = this.schema.safeParse(value ?? {});
    if (!result.success) throw Errors.validation(fieldErrors(result.error));
    return result.data;
  }
}
