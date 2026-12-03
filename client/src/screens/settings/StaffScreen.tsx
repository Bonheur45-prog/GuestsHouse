import { Page, PageHeader } from '../../components/Page';
import { useMe } from '../../lib/session';
import { PeopleTab } from './PeopleTab';

/** STAFF: the people who work here, what each may do (roles) and where. Moved out of Settings. */
export default function StaffScreen() {
  const me = useMe();
  return (
    <Page>
      <PageHeader title="Staff" meta={me.view.company?.name} />
      <PeopleTab />
    </Page>
  );
}
