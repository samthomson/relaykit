import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button, Code, MantineProvider, Paper, Stack, Text, Title } from '@mantine/core';
import { buildRelaykitTheme } from '@relaykit/ui';

// This boundary sits OUTSIDE the app's MantineProvider (it is what catches that tree failing),
// so its fallback has to bring its own.
const fallbackTheme = buildRelaykitTheme();

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      error,
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Error caught by ErrorBoundary:', error, errorInfo);

    this.setState({
      error,
      errorInfo,
    });
  }

  handleReset = () => {
    this.setState({
      hasError: false,
      error: null,
      errorInfo: null,
    });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <MantineProvider theme={fallbackTheme}>
          <Stack align="center" justify="center" mih="100vh" p="md">
            <Paper withBorder p="md" maw={420} w="100%">
              <Stack gap="sm">
                <Title order={4}>something went wrong</Title>
                <Text size="sm" c="dimmed">the app hit an unexpected error.</Text>
                <Code block mah={160} style={{ overflow: 'auto' }}>
                  {this.state.error?.message}
                  {'\n'}
                  {this.state.error?.stack}
                </Code>
                <Button variant="light" onClick={this.handleReset} fullWidth>
                  try again
                </Button>
                <Button variant="default" onClick={() => window.location.reload()} fullWidth>
                  reload page
                </Button>
              </Stack>
            </Paper>
          </Stack>
      </MantineProvider>
      );
    }

    return this.props.children;
  }
}
