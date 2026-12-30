import { customerChangeCategoriesForRoom, type CustomerChangeCategoryId } from '@workspace/catalog-browser';
import { line } from './draftUi';

export function KeepAnythingList({
  roomType, keepCategories, onToggle, testId,
}: {
  roomType: string;
  keepCategories: readonly CustomerChangeCategoryId[];
  onToggle: (id: CustomerChangeCategoryId) => void;
  testId: string;
}) {
  return (
    <fieldset style={{ border: `1px solid ${line}`, borderRadius: 8, margin: '0 0 12px', padding: 10 }}>
      <legend>Items to keep</legend>
      <div role="group" aria-label="Keep anything?" data-testid={testId}
        style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
        {customerChangeCategoriesForRoom(roomType).categories.map((category) => (
          <label key={category.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
            <input type="checkbox" checked={keepCategories.includes(category.id)}
              onChange={() => onToggle(category.id)} data-testid={`keep-category-${category.id}`} />
            {category.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
