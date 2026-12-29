import { createBrowserRouter } from "react-router";
import { Layout } from "./App";
import { RequireSession, SignIn } from "./features/auth/SignIn";
import { EventDetail } from "./features/events/EventDetail";
import { EventList } from "./features/events/EventList";
import { CreateEvent } from "./features/organizer/CreateEvent";
import { Dashboard } from "./features/organizer/Dashboard";
import { OrganizerHome } from "./features/organizer/OrganizerHome";
import { EventPage } from "./features/public/EventPage";
import { Scanner } from "./features/scanner/Scanner";
import { MyTickets } from "./features/tickets/MyTickets";
import { TicketView } from "./features/tickets/TicketView";
import { Money } from "./features/wallet/Money";

const guard = (el: React.ReactNode) => <RequireSession>{el}</RequireSession>;

export const router = createBrowserRouter(
  [
    {
      element: <Layout />,
      children: [
        { path: "/", element: <EventList /> },
        { path: "/signin", element: <SignIn /> },
        { path: "/events/:id", element: <EventDetail /> },
        { path: "/e/:id", element: <EventPage /> },
        { path: "/gate", element: <Scanner /> },
        { path: "/money", element: guard(<Money />) },
        { path: "/tickets", element: guard(<MyTickets />) },
        { path: "/tickets/:tokenId", element: guard(<TicketView />) },
        { path: "/organizer", element: guard(<OrganizerHome />) },
        { path: "/organizer/new", element: guard(<CreateEvent />) },
        { path: "/organizer/events/:id", element: guard(<Dashboard />) },
      ],
    },
    // GitHub Pages serves the app under /<repo>/; locally the base is "/".
  ],
  { basename: import.meta.env.BASE_URL.replace(/\/$/, "") || "/" },
);
