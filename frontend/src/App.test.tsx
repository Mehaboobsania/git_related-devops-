import React from 'react';
import { render, screen } from '@testing-library/react';
import App from './App';

test('renders order workflow dashboard', () => {
  render(<App />);
  const heading = screen.getByText(/order workflow dashboard/i);
  expect(heading).toBeInTheDocument();
});
