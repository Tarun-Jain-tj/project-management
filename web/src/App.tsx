import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Alert, AppBar, Avatar, Box, Button, Card, CardContent, Chip, CircularProgress, Container, CssBaseline, FormControl, Grid, InputLabel, MenuItem, Select, Stack, TextField, ThemeProvider, Toolbar, Typography, createTheme } from '@mui/material';

const theme = createTheme({ palette: { primary: { main: '#345b50' }, secondary: { main: '#c45a36' }, background: { default: '#f4f6f3' } }, shape: { borderRadius: 6 } });
const API_URL = import.meta.env.VITE_GRAPHQL_URL || 'http://localhost:4000/';
const priorityColors = { URGENT: '#b63d32', HIGH: '#ca6a2c', MEDIUM: '#3977a8', LOW: '#397b5d', NONE: '#767c78' } as const;
type Priority = keyof typeof priorityColors;
type User = { id: string; name: string; email: string };
type Status = { id: string; name: string; category: string; position: number };
type Project = { id: string; key: string; name: string; organizationId: string; statuses: Status[] };
type Organization = { id: string; name: string; slug: string; projects: Project[] };
type Task = { id: string; identifier: string; title: string; description: string | null; status: Status; priority: Priority; assignee: User | null; dueDate: string | null; position: number; version: number; isOverdue: boolean };
type Summary = { total: number; overdue: number; byStatus: { status: Status; count: number }[]; byPriority: { priority: Priority; count: number }[] };
type GraphQLResponse<T> = { data?: T; errors?: { message: string; extensions?: { code?: string } }[] };

async function request<T>(query: string, variables: Record<string, unknown> = {}, token?: string): Promise<T> {
    const response = await fetch(API_URL, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ query, variables }) });
    const result = await response.json() as GraphQLResponse<T>;
    if (!response.ok || result.errors?.length || !result.data) throw new Error(result.errors?.[0]?.message || 'The server request failed.');
    return result.data;
}

function TaskCard({ task, onDragStart }: { task: Task; onDragStart: (event: React.DragEvent, task: Task) => void }) {
    const initials = task.assignee?.name.split(' ').map((part) => part[0]).join('') || '?';
    return <Card draggable onDragStart={(event) => onDragStart(event, task)} variant="outlined" sx={{ mb: 1, borderLeft: `4px solid ${priorityColors[task.priority]}`, cursor: 'grab', '&:hover': { boxShadow: 2 } }}>
        <CardContent sx={{ p: 1.25, '&:last-child': { pb: 1.25 } }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center"><Typography variant="caption" color="text.secondary">{task.identifier}</Typography><Chip size="small" label={task.priority.toLowerCase()} sx={{ height: 20, bgcolor: priorityColors[task.priority], color: '#fff' }} /></Stack>
            <Typography sx={{ fontWeight: 600, my: 1 }}>{task.title}</Typography>
            <Stack direction="row" justifyContent="space-between" alignItems="center"><Typography variant="caption" color={task.isOverdue ? 'error.main' : 'text.secondary'}>{task.dueDate ? `${task.isOverdue ? 'Overdue' : 'Due'} ${task.dueDate}` : 'No due date'}</Typography><Avatar title={task.assignee?.name || 'Unassigned'} sx={{ width: 26, height: 26, fontSize: 11 }}>{initials}</Avatar></Stack>
        </CardContent>
    </Card>;
}

function AuthForm({ onAuthenticated }: { onAuthenticated: (token: string) => void }) {
    const [mode, setMode] = useState<'login' | 'signup'>('login');
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [organizationName, setOrganizationName] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const submit = async (event: FormEvent) => {
        event.preventDefault(); setError(''); setBusy(true);
        try {
            const mutation = mode === 'login'
                ? `mutation Login($input: LoginInput!) { logIn(input: $input) { token user { id name email } } }`
                : `mutation SignUp($input: SignUpInput!) { signUp(input: $input) { token user { id name email } } }`;
            const input = mode === 'login' ? { email, password } : { name, email, password, organizationName };
            const data = await request<{ logIn?: { token: string }; signUp?: { token: string } }>(mutation, { input });
            onAuthenticated((data.logIn || data.signUp)!.token);
        } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to authenticate.'); }
        finally { setBusy(false); }
    };

    return <Container maxWidth="sm" sx={{ py: { xs: 5, md: 10 } }}>
        <Typography variant="overline" color="secondary.main">WORKSPACE ACCESS</Typography>
        <Typography variant="h3" sx={{ fontWeight: 700, mb: 1 }}>Project Board</Typography>
        <Typography color="text.secondary" sx={{ mb: 3 }}>Sign in to your organization, or create a workspace to get started.</Typography>
        <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
            <Button variant={mode === 'login' ? 'contained' : 'outlined'} onClick={() => setMode('login')}>Sign in</Button>
            <Button variant={mode === 'signup' ? 'contained' : 'outlined'} onClick={() => setMode('signup')}>Create account</Button>
        </Stack>
        <Card variant="outlined"><CardContent component="form" onSubmit={submit} sx={{ display: 'grid', gap: 2, p: 3 }}>
            {error && <Alert severity="error">{error}</Alert>}
            {mode === 'signup' && <><TextField label="Your name" autoComplete="name" required value={name} onChange={(event) => setName(event.target.value)} /><TextField label="Organization name" autoComplete="organization" required value={organizationName} onChange={(event) => setOrganizationName(event.target.value)} /></>}
            <TextField label="Email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
            <TextField label="Password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required inputProps={{ minLength: 12 }} value={password} onChange={(event) => setPassword(event.target.value)} helperText={mode === 'signup' ? 'Use at least 12 characters.' : undefined} />
            <Button type="submit" variant="contained" disabled={busy}>{busy ? <CircularProgress size={22} color="inherit" /> : mode === 'login' ? 'Sign in' : 'Create workspace'}</Button>
        </CardContent></Card>
    </Container>;
}

export default function App() {
    const [token, setToken] = useState(() => localStorage.getItem('pm_access_token'));
    const [user, setUser] = useState<User | null>(null);
    const [organizations, setOrganizations] = useState<Organization[]>([]);
    const [projectId, setProjectId] = useState('');
    const [tasks, setTasks] = useState<Task[]>([]);
    const [summary, setSummary] = useState<Summary | null>(null);
    const [query, setQuery] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [authLoading, setAuthLoading] = useState(Boolean(token));
    const allProjects = organizations.flatMap((organization) => organization.projects);
    const project = allProjects.find((item) => item.id === projectId) || allProjects[0];
    const visible = useMemo(() => tasks.filter((task) => `${task.title} ${task.identifier}`.toLowerCase().includes(query.trim().toLowerCase())), [tasks, query]);

    const signOut = () => { localStorage.removeItem('pm_access_token'); setToken(null); setUser(null); setOrganizations([]); setTasks([]); setSummary(null); setProjectId(''); };
    const authenticate = (value: string) => { localStorage.setItem('pm_access_token', value); setToken(value); };

    useEffect(() => {
        if (!token) { setAuthLoading(false); return; }
        let active = true;
        setAuthLoading(true); setError('');
        Promise.all([
            request<{ me: User }>('query { me { id name email } }', {}, token),
            request<{ organizations: Organization[] }>('query { organizations { id name slug projects { id key name organizationId statuses { id name category position } } } }', {}, token),
        ]).then(([meData, orgData]) => {
            if (!active) return;
            setUser(meData.me); setOrganizations(orgData.organizations);
            const projects = orgData.organizations.flatMap((organization) => organization.projects);
            setProjectId((current) => projects.some((item) => item.id === current) ? current : projects[0]?.id || '');
        }).catch((reason: unknown) => {
            if (!active) return;
            setError(reason instanceof Error ? reason.message : 'Unable to load your account.');
            signOut();
        }).finally(() => { if (active) setAuthLoading(false); });
        return () => { active = false; };
    }, [token]);

    const reloadBoard = async (selected: Project, accessToken: string) => {
        const [taskData, summaryData] = await Promise.all([
            request<{ tasks: { edges: { node: Task }[] } }>('query BoardTasks($projectId: ID!, $first: Int!) { tasks(projectId: $projectId, first: $first) { edges { node { id identifier title description status { id name category position } priority assignee { id name email } dueDate position version isOverdue } } } }', { projectId: selected.id, first: 100 }, accessToken),
            request<{ taskSummary: Summary }>('query BoardSummary($projectId: ID!) { taskSummary(projectId: $projectId) { total overdue byStatus { count status { id name category position } } byPriority { priority count } } }', { projectId: selected.id }, accessToken),
        ]);
        setTasks(taskData.tasks.edges.map((edge) => edge.node)); setSummary(summaryData.taskSummary);
    };

    useEffect(() => {
        if (!token || !project) return;
        let active = true;
        setLoading(true); setError('');
        reloadBoard(project, token).catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : 'Unable to load this board.'); }).finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [token, projectId, organizations.length]);

    const moveTask = async (task: Task, nextStatus: Status) => {
        if (!token || task.status.id === nextStatus.id) return;
        const previous = tasks;
        setTasks((current) => current.map((item) => item.id === task.id ? { ...item, status: nextStatus, version: item.version + 1 } : item));
        try {
            await request<{ moveTask: Task }>('mutation MoveTask($input: MoveTaskInput!) { moveTask(input: $input) { id identifier title description status { id name category position } priority assignee { id name email } dueDate position version isOverdue } }', { input: { id: task.id, statusId: nextStatus.id, expectedVersion: task.version } }, token);
            if (project) await reloadBoard(project, token);
        } catch (reason) {
            setTasks(previous); setError(reason instanceof Error ? reason.message : 'The task could not be moved.');
        }
    };

    if (authLoading) return <ThemeProvider theme={theme}><CssBaseline/><Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}><CircularProgress/></Box></ThemeProvider>;
    if (!token || !user) return <ThemeProvider theme={theme}><CssBaseline/><AuthForm onAuthenticated={authenticate}/></ThemeProvider>;

    const statusCounts = new Map((summary?.byStatus || []).map((item) => [item.status.id, item.count]));
    const inProgress = (summary?.byStatus || []).filter((item) => item.status.category === 'IN_PROGRESS').reduce((total, item) => total + item.count, 0);
    const done = (summary?.byStatus || []).filter((item) => item.status.category === 'DONE').reduce((total, item) => total + item.count, 0);

    return <ThemeProvider theme={theme}><CssBaseline/><AppBar position="sticky" color="inherit" elevation={0} sx={{ borderBottom: 1, borderColor: 'divider' }}><Toolbar><Typography variant="h6" sx={{ flexGrow: 1, fontWeight: 700 }}>Project Board</Typography><Typography variant="body2" sx={{ mr: 2 }}>{user.name}</Typography><Button onClick={signOut}>Sign out</Button></Toolbar></AppBar>
        <Container maxWidth={false} sx={{ py: 3 }}>
            {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 3 }}>
                <FormControl size="small" sx={{ minWidth: 240 }}><InputLabel>Project</InputLabel><Select label="Project" value={project?.id || ''} onChange={(event) => setProjectId(event.target.value)}>{allProjects.map((item) => <MenuItem key={item.id} value={item.id}>{item.key} · {item.name}</MenuItem>)}</Select></FormControl>
                {project && <Typography color="text.secondary">{organizations.find((organization) => organization.id === project.organizationId)?.name}</Typography>}
                <Box sx={{ flexGrow: 1 }}/><TextField size="small" label="Search tasks" value={query} onChange={(event) => setQuery(event.target.value)}/>
            </Stack>
            {!project ? <Alert severity="info">This account has no project yet.</Alert> : <>
                <Grid container spacing={2} sx={{ mb: 3 }}>{[['Tasks', summary?.total ?? 0], ['Overdue', summary?.overdue ?? 0], ['In progress', inProgress], ['Done', done]].map(([label, value]) => <Grid item xs={6} md={3} key={String(label)}><Card variant="outlined"><CardContent><Typography variant="caption" color="text.secondary">{label}</Typography><Typography variant="h5" sx={{ fontWeight: 700 }}>{value}</Typography></CardContent></Card></Grid>)}</Grid>
                {loading ? <Box sx={{ display: 'grid', placeItems: 'center', minHeight: 240 }}><CircularProgress/></Box> : tasks.length === 0 ? <Card variant="outlined"><CardContent><Typography variant="h6">No tasks yet</Typography><Typography color="text.secondary">Your workspace and default statuses are ready. Create tasks through the API to populate this board.</Typography></CardContent></Card> : <Box sx={{ display: 'flex', gap: 2, overflowX: 'auto', pb: 2, alignItems: 'flex-start' }}>
                    {project.statuses.map((status) => { const columnTasks = visible.filter((task) => task.status.id === status.id); return <Card key={status.id} variant="outlined" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const taskId = event.dataTransfer.getData('text/plain'); const dragged = tasks.find((task) => task.id === taskId); if (dragged) void moveTask(dragged, status); }} sx={{ width: 280, minWidth: 280, maxHeight: 650, overflowY: 'auto', p: 1, bgcolor: '#eef1ed' }}>
                        <Stack direction="row" justifyContent="space-between" sx={{ mb: 1, px: .5 }}><Typography fontWeight={700}>{status.name}</Typography><Chip size="small" label={statusCounts.get(status.id) || 0}/></Stack>
                        {columnTasks.map((task) => <TaskCard key={task.id} task={task} onDragStart={(event, item) => event.dataTransfer.setData('text/plain', item.id)}/>)}
                        {columnTasks.length === 0 && <Typography variant="caption" color="text.secondary" sx={{ p: 1 }}>No tasks</Typography>}
                    </Card>; })}
                </Box>}
            </>}
        </Container>
    </ThemeProvider>;
}
