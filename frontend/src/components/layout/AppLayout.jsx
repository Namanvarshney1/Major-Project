import React, { useState } from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
export const AppLayout = ({ children }) => {
    const [mobileNavOpen, setMobileNavOpen] = useState(false);
    return (<div className="min-h-screen bg-[#fbf9f0] text-[#1b1c17]">
      <Sidebar isOpen={mobileNavOpen} onClose={() => setMobileNavOpen(false)}/>
      <div className="lg:pl-72">
        <Header onMenuClick={() => setMobileNavOpen(true)}/>
        <main className="pt-20 lg:pt-24 min-h-[calc(100vh-4rem)] p-4 sm:p-6 lg:p-8">
          {children || <Outlet />}
        </main>
      </div>
    </div>);
};
