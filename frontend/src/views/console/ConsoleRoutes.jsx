import { Routes, Route, Navigate } from 'react-router-dom'
import ConsoleShell, { SectionGate } from './ConsoleShell.jsx'
import Overview from './Overview.jsx'
import Users from './Users.jsx'
import UserPage from './UserPage.jsx'
import Invites from './Invites.jsx'
import Material from './Material.jsx'
import Exercises from './Exercises.jsx'
import ExercisePage from './ExercisePage.jsx'
import Coach from './Coach.jsx'
import Activity from './Activity.jsx'
import Professionals from './Professionals.jsx'
import ProfessionalPage from './ProfessionalPage.jsx'
import ProStudents from './ProStudents.jsx'
import ProStudentPage from './ProStudentPage.jsx'
import ProCodes from './ProCodes.jsx'

// /console/* — mounted by App.jsx in place of the app (no #app, no tab bar). Each route sits
// behind SectionGate, so a section this user may not see is not reachable by typing its URL.
const gate = (id, el) => <SectionGate id={id}>{el}</SectionGate>

export default function ConsoleRoutes() {
  return <Routes>
    <Route path="/console" element={<ConsoleShell />}>
      <Route index element={gate('overview', <Overview />)} />
      <Route path="users" element={gate('users', <Users />)} />
      <Route path="users/:id" element={gate('users', <UserPage />)} />
      <Route path="professionals" element={gate('professionals', <Professionals />)} />
      <Route path="professionals/:id" element={gate('professionals', <ProfessionalPage />)} />
      <Route path="invites" element={gate('invites', <Invites />)} />
      <Route path="equipment" element={gate('equipment', <Material />)} />
      <Route path="exercises" element={gate('exercises', <Exercises />)} />
      <Route path="exercises/:id" element={gate('exercises', <ExercisePage />)} />
      <Route path="coach" element={gate('coach', <Coach />)} />
      <Route path="activity" element={gate('activity', <Activity />)} />
      <Route path="pro/students" element={gate('pro-students', <ProStudents />)} />
      <Route path="pro/students/:id" element={gate('pro-students', <ProStudentPage />)} />
      <Route path="pro/codes" element={gate('pro-codes', <ProCodes />)} />
      <Route path="*" element={<Navigate to="/console" replace />} />
    </Route>
  </Routes>
}
