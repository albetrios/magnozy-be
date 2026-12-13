import { ValidationError } from '@/shared/errors/index.js';
import {
  PUBLIC_ID_REGEX,
  type PublicIdEntity,
  publicIdPatternFor,
} from '@/shared/utils/identity/public-id.util.js';

/**
 * Asserts that `value` is a valid public id — of `entity` when given (its own prefix, e.g. `cbac_`
 * for `contactBulkAction`), of any entity otherwise; throws a {@link ValidationError} naming
 * `fieldName` on failure.
 */
export function validatePublicIdParam({
  value,
  fieldName,
  entity,
}: {
  value: string;
  fieldName: string;
  /** The entity whose prefix the id must carry; absent = any registered shape. */
  entity?: PublicIdEntity;
}): string {
  const pattern = entity === undefined ? PUBLIC_ID_REGEX : publicIdPatternFor(entity);
  if (!pattern.test(value)) {
    throw new ValidationError('errors:invalidInput', undefined, undefined, [
      { field: fieldName, messageKey: 'errors:validation.invalidPublicId' },
    ]);
  }
  return value;
}
