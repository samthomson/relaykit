import { useLocation } from "react-router-dom";
import { Anchor, Stack, Text, Title } from "@mantine/core";

const NotFound = () => {
  const location = useLocation();

  return (
    <Stack align="center" justify="center" mih="100vh" gap="xs">
      <Title order={2}>404</Title>
      <Text c="dimmed">page not found</Text>
      <Anchor href="/" size="sm">return home</Anchor>
      <Text size="xs" c="dimmed" ff="monospace">{location.pathname}</Text>
    </Stack>
  );
};

export default NotFound;
