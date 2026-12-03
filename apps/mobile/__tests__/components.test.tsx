import { fireEvent, render, screen } from '@testing-library/react-native';
import { type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/StateView';
import { Text } from '@/components/ui/Text';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

function wrap(node: ReactNode) {
  return render(<ThemeProvider>{node}</ThemeProvider>);
}

describe('UI components', () => {
  it('renders text', async () => {
    await wrap(<Text variant="title1">Hello Minglo</Text>);
    expect(screen.getByText('Hello Minglo')).toBeTruthy();
  });

  it('fires button presses and exposes accessibility state', async () => {
    const onPress = jest.fn();
    await wrap(<Button label="Continue" onPress={onPress} testID="btn" />);
    fireEvent.press(screen.getByTestId('btn'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Continue')).toBeTruthy();
  });

  it('does not fire disabled buttons', async () => {
    const onPress = jest.fn();
    await wrap(<Button label="Buy" onPress={onPress} disabled testID="btn" />);
    fireEvent.press(screen.getByTestId('btn'));
    expect(onPress).not.toHaveBeenCalled();
  });

  it('renders empty states with an action', async () => {
    const onAction = jest.fn();
    await wrap(
      <EmptyState
        icon="sparkles-outline"
        title="Nothing here"
        body="Come back later"
        actionLabel="Reload"
        onAction={onAction}
      />,
    );
    expect(screen.getByText('Nothing here')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Reload'));
    expect(onAction).toHaveBeenCalled();
  });
});
