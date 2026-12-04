import { fireEvent, render, screen } from '@testing-library/react-native';
import { PersonTile } from '@/components/discover/PersonTile';
import { EMPTY_DISCOVER_FILTERS, activeFilterCount } from '@/stores/discover';
import { ThemeProvider } from '@/theme/ThemeProvider';

describe('discover', () => {
  it('counts only filters that differ from the defaults', () => {
    expect(activeFilterCount(EMPTY_DISCOVER_FILTERS)).toBe(0);
    expect(
      activeFilterCount({
        ...EMPTY_DISCOVER_FILTERS,
        countryCodes: ['PK'],
        city: '  ',
        onlineOnly: true,
        ageMin: 25,
        ageMax: 30,
      }),
    ).toBe(3);
  });

  it('renders a member tile and opens it', async () => {
    const onPress = jest.fn();
    await render(
      <ThemeProvider>
        <PersonTile
          person={{
            userId: 'u1',
            displayName: 'Ayesha',
            age: 29,
            verified: true,
            photoUrl: null,
            online: true,
            subtitle: 'Lahore · ~4 km',
          }}
          onPress={onPress}
        />
      </ThemeProvider>,
    );
    expect(screen.getByText('Ayesha, 29')).toBeTruthy();
    expect(screen.getByText('Lahore · ~4 km')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Ayesha, 29'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
