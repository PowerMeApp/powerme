/**
 * Search-and-pick field shared by the admin forms (T161 DriverPicker, T173 model and station of
 * "Đăng ký trụ"): a search box; matches appear as a list of buttons under it; picking one turns
 * the field into the chosen item with "Đổi" to pick again. The caller does the search (server
 * query or a filter of a loaded list) and passes the result state in.
 */
import { Button, Text, TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { FieldError } from '../components/Field';

export interface SearchPickerResults<T> {
  /** undefined while there is nothing to show yet (query too short). */
  items: readonly T[] | undefined;
  loading?: boolean;
  /** A Vietnamese message when the search failed. */
  error?: string | undefined;
}

export function SearchPicker<T>({
  label,
  value,
  onChange,
  query,
  onQuery,
  results,
  itemKey,
  renderItem,
  placeholder,
  emptyText,
  resultsLabel,
  error,
  maxLength = 100,
}: {
  label: string;
  value: T | null;
  onChange: (item: T | null) => void;
  query: string;
  onQuery: (text: string) => void;
  results: SearchPickerResults<T>;
  itemKey: (item: T) => string;
  /** One line for a match and for the chosen item: bold name, muted details. */
  renderItem: (item: T) => ReactNode;
  placeholder?: string;
  emptyText: string;
  /** Accessible name of the list of matches. */
  resultsLabel: string;
  /** Validation message under the field (red, linked to the input). */
  error?: string | undefined;
  maxLength?: number;
}) {
  if (value)
    return (
      <div className="field search-picker">
        {label}
        <div className="picked-driver">
          <span>{renderItem(value)}</span>
          <Button
            type="button"
            size="compact-sm"
            variant="default"
            aria-label={`Đổi ${label.toLowerCase()}`}
            onClick={() => onChange(null)}
          >
            Đổi
          </Button>
        </div>
        {/* A server refusal of the chosen item (e.g. a model hidden meanwhile) shows here. */}
        <FieldError message={error} />
      </div>
    );
  return (
    <div className="search-picker">
      <TextInput
        label={label}
        type="search"
        value={query}
        maxLength={maxLength}
        placeholder={placeholder}
        // Mantine links the message to the input (aria-invalid, aria-describedby); it carries the
        // house `.form-error` look (D43).
        error={error}
        classNames={{ error: 'form-error' }}
        leftSection={<IconSearch size={16} aria-hidden="true" />}
        onChange={(e) => onQuery(e.currentTarget.value)}
      />
      {results.items === undefined && !results.loading && !results.error ? null : results.error ? (
        <p role="alert" className="form-error">
          {results.error}
        </p>
      ) : results.loading || !results.items ? (
        <Text size="sm" c="dimmed" mt={6}>
          Đang tìm…
        </Text>
      ) : results.items.length === 0 ? (
        <p className="muted small">{emptyText}</p>
      ) : (
        <ul className="driver-results" aria-label={resultsLabel}>
          {results.items.map((item) => (
            <li key={itemKey(item)}>
              <Button
                type="button"
                variant="default"
                justify="flex-start"
                onClick={() => onChange(item)}
              >
                {renderItem(item)}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
