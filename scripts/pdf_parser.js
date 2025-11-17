const fs = require('fs');
const path = require('path');

async function parsePDFQuestions() {
  try {
    console.log('Reading PDF file...');
    const dataBuffer = fs.readFileSync('./lebenindeutschland-2025.pdf');
    
    // Use pdf-parse - PDFParse is a class that takes options with data property
    const { PDFParse } = require('pdf-parse');
    
    // Create parser instance with the PDF buffer
    const parser = new PDFParse({ data: dataBuffer });
    
    // Get text from PDF
    const textData = await parser.getText({ first: 1, last: 111 }); // Get text from pages 1-111
    
    console.log(`✅ PDF parsed successfully!`);
    console.log(`   Total pages in PDF: ${textData.total}`);
    console.log(`   Pages extracted: 1-111`);
    console.log(`   Text length: ${textData.text.length} characters\n`);
    
    // Extract questions from the text
      const questions = extractQuestions(textData.text); // Extract all questions
    
    // Save to JSON file
    const outputPath = path.join(__dirname, 'data', 'questions_pdf.json');
    fs.writeFileSync(outputPath, JSON.stringify(questions, null, 2), 'utf8');
    
    console.log(`\n✅ Successfully extracted ${questions.length} questions!`);
    console.log(`   Saved to: ${outputPath}`);
    console.log(`   File size: ${(fs.statSync(outputPath).size / 1024).toFixed(2)} KB\n`);
    
    // Display sample
    console.log('Sample questions:');
    questions.forEach((q, idx) => {
      console.log(`\n${idx + 1}. Question ${q.id}:`);
      console.log(`   Text: ${q.text.substring(0, 80)}...`);
      console.log(`   Options: ${q.options.length}`);
      console.log(`   Correct Answer: ${q.answerText || 'Not found'}`);
    });
    
    return questions;
    
  } catch (error) {
    console.error('Error parsing PDF:', error);
    throw error;
  }
}

function extractQuestions(text, maxQuestions = Infinity) {
  const questions = [];
  const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);
  
  let currentQuestion = null;
  let questionNumber = 1;
  let currentOptions = [];
  let collectingQuestion = false;
  let collectingOptions = false;
  
  // Debug: show first 50 lines to understand structure
  console.log('First 30 lines of PDF text:');
  lines.slice(0, 30).forEach((line, idx) => {
    console.log(`  ${idx + 1}: ${line.substring(0, 80)}`);
  });
  console.log('\n');
  
  // Find where questions actually start (skip header/title pages)
  let startIndex = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].match(/^Aufgabe\s+1$/i)) {
      startIndex = i;
      console.log(`Found first question at line ${i + 1}\n`);
      break;
    }
  }
  
  for (let i = startIndex; i < lines.length && questions.length < maxQuestions; i++) {
    const line = lines[i];
    
    // Look for question patterns - "Aufgabe X" format
    const aufgabeMatch = line.match(/^Aufgabe\s+(\d+)$/i);
    const questionNumMatch = line.match(/^(\d+)\.?\s+(.+)$/);
    const frageMatch = line.match(/Frage\s+(\d+)[:.]?\s*(.+)$/i);
    
    // Check if this is a question start (Aufgabe X on its own line)
    if (aufgabeMatch) {
      const num = parseInt(aufgabeMatch[1]);
      
      // Save previous question if exists
      if (currentQuestion && currentQuestion.text && currentOptions.length >= 2) {
        currentQuestion.options = currentOptions;
        // Set default answer if not found
        if (currentQuestion.answerIndex < 0 && currentOptions.length > 0) {
          currentQuestion.answerIndex = 0;
          currentQuestion.answerText = currentOptions[0];
        }
        questions.push(currentQuestion);
        if (questions.length >= maxQuestions) break;
      }
      
      // Start new question - the question text will be on the next line(s)
      currentQuestion = {
        id: num,
        text: '',
        options: [],
        answerIndex: -1,
        answerText: null,
        category: 'general'
      };
      currentOptions = [];
      collectingQuestion = true;
      collectingOptions = false;
      questionNumber = num + 1;
      continue;
    }
    
    // If we have "Aufgabe X" and next line is question text
    if (currentQuestion && collectingQuestion && currentQuestion.text === '' && line.length > 10) {
      // This should be the question text - skip if it's another "Aufgabe" line or option
      if (!line.match(/^[a-d][\)\.]|^[1-4][\)\.]|richtige\s+antwort|^Aufgabe|^[☐□✓✔▪▫]/i) && 
          !line.startsWith('\t') && !(line[0] === ' ' && line.length < 100)) {
        currentQuestion.text = line;
        continue;
      }
    }
    
    // Look for options - they have checkbox symbols followed by tab
    // The checkbox is a special character (looks like □) followed by \t
    // Pattern: checkbox char + tab + text
    const checkboxTabMatch = line.match(/^[^\w]\s*\t(.+)$/); // Any non-word char (checkbox) + tab + text
    const checkboxMatch = line.match(/[☐□✓✔▪▫]\s*(.+)$/);
    const optionMatchA = line.match(/^([a-d])[\)\.]\s*(.+)$/i);
    const optionMatchNum = line.match(/^([1-4])[\)\.]\s*(.+)$/);
    // Check for tab-indented lines (options are usually indented with tabs after checkbox)
    const hasTabAfterCheckbox = line.includes('\t') && line.length < 150;
    
    if (checkboxTabMatch || checkboxMatch || optionMatchA || optionMatchNum || 
        (hasTabAfterCheckbox && currentQuestion && currentOptions.length < 4 && !line.match(/^Aufgabe/i))) {
      collectingOptions = true;
      collectingQuestion = false;
      
      let optionText = '';
      if (checkboxTabMatch) {
        // Extract text after tab
        optionText = checkboxTabMatch[1].trim();
      } else if (checkboxMatch) {
        optionText = checkboxMatch[1].trim();
      } else if (optionMatchA) {
        optionText = optionMatchA[2].trim();
      } else if (optionMatchNum) {
        optionText = optionMatchNum[2].trim();
      } else if (hasTabAfterCheckbox) {
        // Extract text after first tab
        const tabIndex = line.indexOf('\t');
        if (tabIndex >= 0) {
          optionText = line.substring(tabIndex + 1).trim();
        }
      }
      
      // Clean up option text (remove page markers like "-- X of 191 --")
      optionText = optionText.replace(/\s*--\s*\d+\s+of\s+\d+\s*--.*$/i, '');
      optionText = optionText.replace(/\s*Seite\s+\d+\s+von\s+\d+.*$/i, '');
      
      if (optionText.length > 3 && !optionText.match(/^Aufgabe|^Richtige|^Teil|^Schule/i)) {
        currentOptions.push(optionText);
      }
      continue;
    }
    
    // If we're collecting a question, add to question text (multi-line questions)
    if (collectingQuestion && currentQuestion && line.length > 5) {
      // Don't add if it looks like an option, answer, or next question
      if (!line.match(/^[a-d][\)\.]|^[1-4][\)\.]|richtige\s+antwort|aufgabe|^[☐□✓✔]/i) && 
          !line.match(/^\s{2,}/)) { // Not heavily indented (which would be options)
        if (currentQuestion.text) {
          currentQuestion.text += ' ' + line;
        } else {
          currentQuestion.text = line;
        }
      } else {
        collectingQuestion = false;
        if (line.match(/^[☐□✓✔]|^\s{2,}/)) {
          collectingOptions = true;
        }
      }
    }
    
    // If we're collecting options, check if this line continues an option
    if (collectingOptions && currentOptions.length > 0 && line.length > 3) {
      // If it doesn't start with a new option marker or checkbox, it's continuation of last option
      if (!line.match(/^[a-d][\)\.]|^[1-4][\)\.]|^Aufgabe|^[☐□✓✔▪▫]|[^\w]\s*\t/i)) {
        // Clean up the continuation line
        let continuation = line.trim();
        continuation = continuation.replace(/\s*--\s*\d+\s+of\s+\d+\s*--.*$/i, '');
        continuation = continuation.replace(/\s*Seite\s+\d+\s+von\s+\d+.*$/i, '');
        if (continuation.length > 0) {
          currentOptions[currentOptions.length - 1] += ' ' + continuation;
        }
      }
    }
    
    // Look for correct answer - "Richtige Antwort: X" or similar
    // In PDF, correct answer might be marked with ✓ or ✔ or mentioned separately
    if (currentQuestion && line.toLowerCase().includes('richtige')) {
      const answerMatch = line.match(/richtige\s+antwort[:\s]+([a-d]|1|2|3|4)/i);
      if (answerMatch) {
        const answerChar = answerMatch[1].toLowerCase();
        let answerIndex = -1;
        
        if (answerChar >= 'a' && answerChar <= 'd') {
          answerIndex = answerChar.charCodeAt(0) - 'a'.charCodeAt(0);
        } else if (answerChar >= '1' && answerChar <= '4') {
          answerIndex = parseInt(answerChar) - 1;
        }
        
        if (answerIndex >= 0 && answerIndex < currentOptions.length) {
          currentQuestion.answerIndex = answerIndex;
          currentQuestion.answerText = currentOptions[answerIndex];
        }
      }
    }
    
    // Also check if an option has a checkmark (✓ or ✔) - that's the correct answer
    if (currentQuestion && currentOptions.length > 0) {
      const checkmarkMatch = line.match(/[✓✔]\s*(.+)$/);
      if (checkmarkMatch) {
        const checkedText = checkmarkMatch[1].trim();
        // Find which option matches
        const answerIndex = currentOptions.findIndex(opt => 
          opt.includes(checkedText) || checkedText.includes(opt)
        );
        if (answerIndex >= 0) {
          currentQuestion.answerIndex = answerIndex;
          currentQuestion.answerText = currentOptions[answerIndex];
        }
      }
    }
    
    // Check if we've hit the next question (Aufgabe X)
    if (currentQuestion && line.match(/^Aufgabe\s+\d+$/i)) {
      const nextNum = parseInt(line.match(/Aufgabe\s+(\d+)/i)[1]);
      if (nextNum > currentQuestion.id) {
        // Save current question before moving to next
        if (currentQuestion.text && currentOptions.length >= 2) {
          currentQuestion.options = currentOptions;
          // Set default answer if not found
          if (currentQuestion.answerIndex < 0 && currentOptions.length > 0) {
            currentQuestion.answerIndex = 0;
            currentQuestion.answerText = currentOptions[0];
          }
          questions.push(currentQuestion);
          if (questions.length >= maxQuestions) break;
        }
        // Will be picked up in next iteration
      }
    }
  }
  
  // Don't forget the last question
  if (currentQuestion && currentQuestion.text && currentOptions.length >= 2) {
    currentQuestion.options = currentOptions;
    // Set default answer if not found
    if (currentQuestion.answerIndex < 0 && currentOptions.length > 0) {
      currentQuestion.answerIndex = 0;
      currentQuestion.answerText = currentOptions[0];
    }
    questions.push(currentQuestion);
  }
  
  // Remove duplicates based on question ID
  const uniqueQuestions = [];
  const seenIds = new Set();
  for (const q of questions) {
    if (!seenIds.has(q.id)) {
      seenIds.add(q.id);
      uniqueQuestions.push(q);
    }
  }
  
  return uniqueQuestions.slice(0, maxQuestions);
}

// Run the parser
parsePDFQuestions()
  .then(() => {
    console.log('\n✅ PDF parsing completed!');
    process.exit(0);
  })
  .catch(error => {
    console.error('\n❌ PDF parsing failed:', error);
    process.exit(1);
  });

