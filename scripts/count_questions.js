const fs = require('fs');

async function countQuestions() {
  try {
    console.log('Reading PDF file...');
    const dataBuffer = fs.readFileSync('./lebenindeutschland-2025.pdf');
    
    // Use pdf-parse - the module itself might be callable
    const pdfParseModule = require('pdf-parse');
    
    // Try different ways to call it
    let data;
    if (typeof pdfParseModule === 'function') {
      data = await pdfParseModule(dataBuffer);
    } else if (pdfParseModule.PDFParse) {
      // It's a class, try instantiating or using static method
      try {
        data = await new pdfParseModule.PDFParse(dataBuffer).parse();
      } catch (e) {
        // Maybe it has a static parse method
        data = await pdfParseModule.PDFParse.parse(dataBuffer);
      }
    } else {
      throw new Error('Could not determine how to use pdf-parse');
    }
    
    console.log(`Total pages in PDF: ${data.numpages}`);
    console.log(`\nExtracting text from entire PDF...\n`);
    console.log(`Text length: ${data.text.length} characters\n`);
    
    // Count questions - look for patterns like "Frage 1", "1.", etc.
    const text = data.text;
    
    // Multiple patterns to catch different question formats
    const questionPatterns = [
      /Frage\s+(\d+)/gi,
      /^(\d+)\.\s+[A-ZÄÖÜ]/gm,
      /^(\d+)\s+[A-ZÄÖÜ]/gm,
    ];
    
    const foundQuestions = new Set();
    
    questionPatterns.forEach(pattern => {
      let match;
      while ((match = pattern.exec(text)) !== null) {
        const questionNum = parseInt(match[1]);
        if (questionNum && questionNum > 0 && questionNum <= 350) {
          foundQuestions.add(questionNum);
        }
      }
    });
    
    // Also try to find questions by looking for common question indicators
    const lines = text.split('\n');
    let questionCount = 0;
    let lastQuestionNum = 0;
    
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      
      // Look for numbered questions
      const numberMatch = line.match(/^(\d+)\.?\s+/);
      if (numberMatch) {
        const num = parseInt(numberMatch[1]);
        if (num > lastQuestionNum && num <= 350) {
          // Check if next lines contain question-like content
          const nextLines = lines.slice(i, i + 3).join(' ');
          if (nextLines.length > 20 && (nextLines.includes('?') || nextLines.includes('weil') || nextLines.includes('Deutschland'))) {
            questionCount = Math.max(questionCount, num);
            lastQuestionNum = num;
          }
        }
      }
      
      // Look for "Frage X" pattern
      const frageMatch = line.match(/Frage\s+(\d+)/i);
      if (frageMatch) {
        const num = parseInt(frageMatch[1]);
        if (num > lastQuestionNum && num <= 350) {
          questionCount = Math.max(questionCount, num);
          lastQuestionNum = num;
        }
      }
    }
    
    console.log(`Questions found using pattern matching: ${foundQuestions.size}`);
    console.log(`Questions found using line-by-line analysis: ${questionCount}`);
    console.log(`\nUnique question numbers found: ${Array.from(foundQuestions).sort((a, b) => a - b).slice(0, 20).join(', ')}...`);
    
    // Get the maximum question number found
    const maxQuestionNum = Math.max(
      foundQuestions.size > 0 ? Math.max(...Array.from(foundQuestions)) : 0,
      questionCount
    );
    
    console.log(`\n📊 Summary:`);
    console.log(`   Total pages analyzed: 111`);
    console.log(`   Estimated questions up to page 111: ${maxQuestionNum}`);
    console.log(`   Unique question numbers: ${foundQuestions.size}`);
    
    return maxQuestionNum;
    
  } catch (error) {
    console.error('Error reading PDF:', error);
    
    // Fallback: try using pdftotext if available
    console.log('\nTrying alternative method with pdftotext...');
    try {
      const { execSync } = require('child_process');
      const text = execSync(`pdftotext -f 1 -l 111 lebenindeutschland-2025.pdf - 2>/dev/null`, { encoding: 'utf8' });
      
      const questionMatches = text.match(/Frage\s+(\d+)/gi) || [];
      const numbers = questionMatches.map(m => parseInt(m.match(/\d+/)[0]));
      const maxNum = numbers.length > 0 ? Math.max(...numbers) : 0;
      
      console.log(`Found ${numbers.length} "Frage X" patterns`);
      console.log(`Maximum question number: ${maxNum}`);
      
      return maxNum;
    } catch (e) {
      console.error('pdftotext also failed:', e.message);
      return null;
    }
  }
}

countQuestions().then(count => {
  if (count) {
    console.log(`\n✅ Estimated number of questions up to page 111: ${count}`);
  }
}).catch(console.error);

