import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import CategoryPicker from './CategoryPicker';
global.IS_REACT_ACT_ENVIRONMENT = true;
test('searches categories, selects a match, and closes the menu', () => {
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container); const onChange = jest.fn();
  act(() => root.render(<CategoryPicker groups={[["Sports", 10], ["Movies", 20]]} value="" onChange={onChange} />));
  act(() => container.querySelector('button').click());
  act(() => Simulate.change(container.querySelector('input'), { target: { value: 'sport' } }));
  expect(container.querySelector('.category-options').textContent).not.toContain('Movies');
  act(() => [...container.querySelectorAll('.category-options button')].find(button => button.textContent.includes('Sports')).click());
  expect(onChange).toHaveBeenCalledWith('Sports'); expect(container.querySelector('input')).toBeNull();
  act(() => root.unmount()); container.remove();
});
