import { zonedNow, type PropertyView } from '../../contracts';
import { useState } from 'react';
import { Page, PageHeader, Skeleton } from '../../components/Page';
import { Banner, Empty, Section, Segmented } from '../../components/ui';
import { useMe } from '../../lib/session';
import { useResource } from '../../lib/useResource';
import { RatesSection } from '../settings/RatesSection';
import { RoomsTab } from '../settings/RoomsTab';
import { PriceGrid } from './PriceGrid';

type Tab = 'prices' | 'rooms';

/**
 * ROOMS AND PRICES: what the guesthouse sells and for how much. Prices first (the nights
 * ahead, rate plans and seasons), then the rooms themselves. It was a tab of Settings; owners
 * change prices often, so it has its own page.
 */
export default function RoomsPricesScreen() {
  const me = useMe();
  const [tab, setTab] = useState<Tab>(() =>
    new URLSearchParams(window.location.search).get('tab') === 'rooms' ? 'rooms' : 'prices',
  );
  const properties = useResource<PropertyView[]>('/api/properties', { cacheKey: 'properties' });
  const property = properties.data?.find((p) => p.id === me.propertyId) ?? properties.data?.[0] ?? null;
  const today = zonedNow(me.view.company?.timezone ?? 'Africa/Kigali').day;
  return (
    <Page>
      <PageHeader title="Rooms and prices" meta={property?.name} />
      <Segmented<Tab>
        label="Show"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'prices', label: 'Prices' },
          { value: 'rooms', label: 'Rooms and room types' },
        ]}
      />
      {tab === 'rooms' ? <RoomsTab /> : null}
      {tab === 'prices' ? (
        <>
          {properties.error && !properties.data ? <Banner tone="error">{properties.error}</Banner> : null}
          {!properties.data && !properties.error ? <Skeleton lines={6} /> : null}
          {properties.data && !property ? (
            <Empty title="No guesthouse yet">Add a property under Rooms and room types first.</Empty>
          ) : null}
          {property ? (
            <>
              <Section title="The nights ahead">
                {property.roomTypes.some((t) => !t.archivedAt) ? (
                  <PriceGrid property={property} today={today} />
                ) : (
                  <Empty title="No room types yet">
                    Add room types and their price a night under Rooms and room types.
                  </Empty>
                )}
              </Section>
              <RatesSection key={property.id} property={property} />
            </>
          ) : null}
        </>
      ) : null}
    </Page>
  );
}
